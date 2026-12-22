"""Mass 用的 Colab 传文件小程序（跟着 Mass 走，每次启动写到 本机目录/colab/xfer.py，用 colab 命令行自带的 python 跑）。
xfer.py up <会话> <清单.json> ｜ down <会话> <清单.json> ｜ exec <会话>（代码从标准输入来）；清单 = [{"from": …, "to": …}]，成了最后一行打 OK <字节数>。
官方上传一次把整个文件塞进一个请求，一百多 MB 会超时：这里先打成一个包，切成 4 MB 小块、8 条线一起传，断了重试，两头核对。
报错只说类型：原文里带着连接地址和口令。"""
import base64, concurrent.futures as cf, hashlib, json, os, re, sys, tarfile, tempfile, time, uuid
from pathlib import Path
from colab_cli.common import state
from colab_cli.contents import ContentsClient
from colab_cli.runtime import ColabRuntime
CHUNK, LINES = 4 << 20, 8
def tries(f, *a):
    for i in range(6):
        try: return f(*a)
        except Exception as e:
            if i == 5: raise RuntimeError(type(e).__name__) from None
            time.sleep(1.5 * (i + 1))
class End(Exception): pass
END = re.compile(r'\nMASS-(END|MORE|RC -?\d+)\s*\n')
def once(s, code, limit, say=None):
    """在那边跑一段，边跑边把字交给 say；limit 秒没动静就算断了，返回 None。
    不走官方的 colab exec：它每次用同一个会话编号去连，上一次还没断干净就会丢回信，一直等（12-22 真机器上连着碰到）。
    这里每次都是新编号，看到结束记号就走，不等回信。"""
    ses = state.get_session(state.resolve_session(s))
    def keep(k): ses.kernel_id = k; state.store.add(ses)
    rt, got = ColabRuntime(ses.url, ses.token, kernel_id=ses.kernel_id, on_kernel_started=keep), ['']
    def hook(m):
        if m['header']['msg_type'] != 'stream': return
        t = m['content']['text']; got[0] = got[0] + t
        if say: say(t); got[0] = got[0][-200:]
        if END.search(got[0]): raise End
    try: rt._execute_streaming(code, hook, limit)
    except End: return got[0]
    except Exception as e:   # 走代理时偶尔连不上（十次里一次）：当没回信，外面再来一次
        if getattr(getattr(e, 'response', None), 'status_code', 0) in (401, 404): raise RuntimeError('机器没了（not found）') from None
        return None
    finally: rt.stop()
    return None
def far(s, code, limits=(25, 40, 100, 100, 100, 100)):
    """在那边跑一段。结果先存在那边，没收到回信就再问一次，不会重跑"""
    r = f'/content/_mass_res_{uuid.uuid4().hex[:8]}'
    wrap = f"""import contextlib,io,os
if not os.path.exists({r!r}):
    _o=io.StringIO()
    with contextlib.redirect_stdout(_o): exec({code!r},{{}})
    open({r!r},'w').write(_o.getvalue())
print(open({r!r}).read()+'\\nMASS-END',flush=True)
"""
    for limit in limits:
        o = once(s, wrap, limit)
        if o is not None: return o
    if len(limits) > 1: raise RuntimeError('那边一直没回信')
def client(s): return ContentsClient(state.get_session(state.resolve_session(s)))
def sha(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        while d := f.read(CHUNK): h.update(d)
    return h.hexdigest()
def up(s, items, tmp):
    pack = Path(tmp, 'up.tar'); d = f'/content/_mass_{uuid.uuid4().hex[:8]}'
    with tarfile.open(pack, 'w') as t:
        for x in items: t.add(x['from'], x['to'].lstrip('/'), recursive=False)
    n = pack.stat().st_size; h = sha(pack); c = client(s); far(s, f"import os;os.makedirs({d!r},exist_ok=True)")
    def one(i):
        with open(pack, 'rb') as f: f.seek(i * CHUNK); b = f.read(CHUNK)
        p = f'{d}/{i:05d}'; c._request('PUT', p, json_data=dict(name=f'{i:05d}', path=p, type='file', format='base64', content=base64.b64encode(b).decode()))
    with cf.ThreadPoolExecutor(LINES) as ex: list(ex.map(lambda i: tries(one, i), range(-(-n // CHUNK))))
    o = far(s, f"""import glob,hashlib,os,shutil,tarfile
h=hashlib.sha256();q={d!r}
with open(q+'.tar','wb') as w:
    for p in sorted(glob.glob(q+'/*')):
        b=open(p,'rb').read();h.update(b);w.write(b);os.remove(p)
if h.hexdigest()=={h!r}:
    tarfile.open(q+'.tar').extractall('/',filter='data');print('MASS-OK')
os.remove(q+'.tar');shutil.rmtree(q,ignore_errors=True)""")
    if 'MASS-OK' not in o: raise RuntimeError('传过去的对不上')
    return n
def down(s, items, tmp):
    c = client(s); total = 0
    for x in items:
        d = f'/content/_mass_{uuid.uuid4().hex[:8]}'
        o = far(s, f"""import glob,hashlib,os,tarfile
m=sorted(glob.glob({x['from']!r},recursive=True));d={d!r};os.makedirs(d,exist_ok=True)
root=os.path.dirname({x['from']!r}.split('*')[0].rstrip('/')) or '/'
if '*' in {x['from']!r}: root={x['from']!r}.split('*')[0].rpartition('/')[0] or '/'
if m:
    with tarfile.open(d+'.tar','w') as t:
        for p in m: t.add(p,os.path.relpath(p,root),recursive='*' not in {x['from']!r})
    h=hashlib.sha256();i=0
    with open(d+'.tar','rb') as f:
        while b:=f.read({CHUNK}): open(f'{{d}}/{{i:05d}}.bin','wb').write(b);h.update(b);i+=1
    os.remove(d+'.tar');print('MASS-PARTS',i,h.hexdigest())""")
        ln = [l for l in o.splitlines() if l.startswith('MASS-PARTS')]
        if not ln: raise RuntimeError('那边没有 ' + x['from'])
        _, k, h = ln[0].split(); parts = Path(tmp, uuid.uuid4().hex); parts.mkdir()
        with cf.ThreadPoolExecutor(LINES) as ex: list(ex.map(lambda i: tries(c.download, f'{d}/{i:05d}.bin', str(parts / f'{i:05d}')), range(int(k))))
        pack = parts / 'all.tar'
        with open(pack, 'wb') as w:
            for i in range(int(k)): w.write((parts / f'{i:05d}').read_bytes())
        if sha(pack) != h: raise RuntimeError('取回来的对不上')
        total += pack.stat().st_size; to = Path(x['to']); to.mkdir(parents=True, exist_ok=True)
        with tarfile.open(pack) as t: t.extractall(to, filter='data')
        far(s, f"import shutil;shutil.rmtree({d!r},ignore_errors=True)", (15,))   # 打扫，没回信也不要紧
    return total
if __name__ == '__main__':
    try:
        if sys.argv[1] == 'exec': sys.exit(0 if once(sys.argv[2], sys.stdin.read(), 45, lambda t: print(t, end='', flush=True)) else 3)
        with tempfile.TemporaryDirectory() as tmp: print('OK', {'up': up, 'down': down}[sys.argv[1]](sys.argv[2], json.loads(Path(sys.argv[3]).read_text(encoding='utf8')), tmp))
    except Exception as e:
        print('ERR', e if type(e) is RuntimeError else type(e).__name__); sys.exit(1)
