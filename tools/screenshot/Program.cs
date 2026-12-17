using System.Diagnostics;
using System.Runtime.InteropServices;

namespace MassScreenshot;

/// <summary>
/// Mass 的截图（源自工作台截图插件）：Mass 起这个程序，它常驻托盘、注册全局快捷键，按下就冻结屏幕选区截图。
/// 参数：--hotkey Alt+A  --dir 保存文件夹  --parent Mass 进程号（它退出这里也退出）  --status 状态文件（快捷键注册成没成，给设置页看）
/// --selftest 输出.png：只截整个桌面存下来、把显示器和 DPI 写进状态文件就退出（检查多显示器 / 高 DPI 用）。
/// --preview 输出.png：不弹窗，把带选区、标注、工具栏的遮罩画面和出图画进文件（看界面用）。
/// --capture 输出.png：只截一次就退出（Mass 聊天里的截图按钮用）。选好写进这个文件，退出码 0；取消不写文件，退出码 2。
///   不碰 Mutex 和具名事件：不会叫到别的 Mass 的那份，图也不会交错。--delay 毫秒：等 Mass 窗口让开再冻结屏幕。
/// --clipboard-rearm --parent 进程号：跟截图无关，键鼠共享的剪贴板回传（见 ClipboardRearm.cs）。
/// Mass 设置里「现在截一张」通过具名事件 MassScreenshot.Shoot 叫这里截。
/// </summary>
static class Program
{
    public const string ShootEvent = "MassScreenshot.Shoot";
    public static string SaveDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyPictures), "截图");

    [STAThread]
    static int Main(string[] args)
    {
        string Opt(string name, string fallback = "") { var i = Array.IndexOf(args, name); return i >= 0 && i + 1 < args.Length ? args[i + 1] : fallback; }
        // 放在最前面：这个模式跟截图无关，不碰 Mutex、具名事件、托盘（截图功能关着时也要能跑）
        if (args.Contains("--clipboard-rearm")) return ClipboardRearm.Run(Opt("--parent"));
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        if (Opt("--dir") is { Length: > 0 } dir) SaveDir = dir;
        var status = Opt("--status");

        if (Opt("--selftest") is { Length: > 0 } output)
        {
            using var shot = ScreenShot.Take();
            shot.Image.Save(output, System.Drawing.Imaging.ImageFormat.Png);
            var screens = string.Join("; ", Screen.AllScreens.Select(s => $"{s.DeviceName} {s.Bounds} 主={s.Primary}"));
            using var icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            Status.Write(status, new { virtualScreen = shot.Bounds.ToString(), image = $"{shot.Image.Width}x{shot.Image.Height}", screens, windows = shot.Windows.Count, icon = icon is null ? "" : $"{icon.Width}x{icon.Height}" });
            return 0;
        }
        if (Opt("--preview") is { Length: > 0 } preview)
        {
            using var shot = ScreenShot.Take();
            Overlay.Preview(shot, preview);
            return 0;
        }
        if (Opt("--capture") is { Length: > 0 } capture)
        {
            if (int.TryParse(Opt("--delay"), out var delay) && delay > 0) Thread.Sleep(Math.Min(delay, 5000));
            try
            {
                using var shot = ScreenShot.Take();
                using var overlay = new Overlay(shot, capture);
                if (int.TryParse(Opt("--parent"), out var owner))
                {
                    var mass = Process.GetProcessById(owner);
                    overlay.Shown += (_, _) => _ = mass.WaitForExitAsync().ContinueWith(_ => overlay.BeginInvoke(overlay.Close));
                }
                Application.Run(overlay);
                return overlay.Captured ? 0 : 2;
            }
            catch (Exception e) when (e is System.ComponentModel.Win32Exception or ExternalException or ArgumentException) { return 1; }
        }

        using var single = new Mutex(true, "MassScreenshot.Single", out var first);
        if (!first)
        {
            // 已经有一个在跑：手动打开的（没有 --parent）叫它截一张；Mass 拉起的就安静退出，
            // 不然另一个 Mass（比如开发版）一启动，已经在跑的那个就会莫名其妙弹出截图
            if (Opt("--parent").Length == 0) Signal();
            return 0;
        }

        Process? parent = null;
        if (int.TryParse(Opt("--parent"), out var parentId))
        {
            try { parent = Process.GetProcessById(parentId); }
            catch (ArgumentException) { return 0; }   // Mass 已经不在了
        }
        Application.Run(new Host(Opt("--hotkey", "Alt+A"), status, parent));
        return 0;
    }

    static void Signal()
    {
        if (EventWaitHandle.TryOpenExisting(ShootEvent, out var e)) using (e) e.Set();
    }
}

/// <summary>状态文件：插件页读它显示「快捷键 Alt+A 可以用」或者被占了。</summary>
static class Status
{
    public static void Write(string path, object value)
    {
        if (path.Length == 0) return;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, System.Text.Json.JsonSerializer.Serialize(value, new System.Text.Json.JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }), new System.Text.UTF8Encoding(false));
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }
}

/// <summary>看不见的主窗口：收快捷键消息，挂托盘图标，等「现在截一张」的事件，Mass 退出就跟着退出。</summary>
sealed class Host : Form
{
    const int HotkeyId = 1;
    readonly NotifyIcon tray;
    readonly string hotkeyText, status;
    readonly EventWaitHandle shoot = new(false, EventResetMode.AutoReset, Program.ShootEvent);
    Overlay? overlay;
    EventHandler? balloonClick;
    readonly bool quiet;    // Mass 拉起的：平时不挂托盘图标
    System.Windows.Forms.Timer? balloonTimer;

    public static Host? Current { get; private set; }

    public Host(string hotkey, string status, Process? parent)
    {
        Current = this;
        hotkeyText = hotkey;
        quiet = parent != null;
        this.status = status;
        ShowInTaskbar = false;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        Location = new Point(-32000, -32000);
        Size = new Size(1, 1);
        var menu = new ContextMenuStrip();
        menu.Items.Add($"截图（{hotkey}）", null, (_, _) => Shoot());
        menu.Items.Add("打开截图文件夹", null, (_, _) => OpenFolder());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("关掉截图（在 Mass 设置里再开）", null, (_, _) => Close());
        tray = new NotifyIcon { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath), Text = $"Mass 截图：{hotkey}", ContextMenuStrip = menu, Visible = parent == null };   // Mass 拉起的：开关和快捷键都在 Mass 里，不再多挂一个图标
        tray.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) Shoot(); };
        CreateHandle();
        // 「现在截一张」：等一下让 Mass 窗口的点击动画过去
        new Thread(() => { while (shoot.WaitOne()) { Thread.Sleep(200); BeginInvoke(Shoot); } }) { IsBackground = true }.Start();
        if (parent is not null) _ = parent.WaitForExitAsync().ContinueWith(_ => BeginInvoke(Close));
    }

    protected override void SetVisibleCore(bool value) => base.SetVisibleCore(false);

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        var error = "";
        if (!Hotkey.TryParse(hotkeyText, out var mods, out var key)) error = $"看不懂快捷键「{hotkeyText}」";
        else if (!Native.RegisterHotKey(Handle, HotkeyId, mods | Native.MOD_NOREPEAT, (uint)key)) error = $"快捷键 {hotkeyText} 被别的程序占了（微信、QQ 常用 Alt+A / Ctrl+Alt+A），在 Mass 设置里换一个";
        Status.Write(status, new { hotkey = hotkeyText, ok = error.Length == 0, error, dir = Program.SaveDir, pid = Environment.ProcessId, at = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") });
        if (error.Length > 0) BeginInvoke(() => Notify(error + "。现在可以单击托盘图标截图。", ToolTipIcon.Warning));
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == Native.WM_HOTKEY && m.WParam == HotkeyId) Shoot();
        base.WndProc(ref m);
    }

    public void Shoot()
    {
        if (overlay is { IsDisposed: false }) { overlay.Activate(); return; }
        ScreenShot shot;
        try { shot = ScreenShot.Take(); }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or ExternalException) { Notify("截不了屏：" + e.Message, ToolTipIcon.Error); return; }
        overlay = new Overlay(shot);
        overlay.FormClosed += (_, _) => { shot.Dispose(); overlay = null; };
        overlay.Show();
    }

    public void Notify(string text, ToolTipIcon icon = ToolTipIcon.Info, Action? onClick = null)
    {
        if (balloonClick is not null) tray.BalloonTipClicked -= balloonClick;
        balloonClick = onClick is null ? null : (_, _) => onClick();
        if (balloonClick is not null) tray.BalloonTipClicked += balloonClick;
        // Mass 拉起的平时不挂托盘图标，但图标不显示时 Windows 不弹气泡：弹的这几秒先露出来
        tray.Visible = true;
        if (quiet)
        {
            balloonTimer ??= NewBalloonTimer();
            balloonTimer.Stop();
            balloonTimer.Start();
        }
        tray.ShowBalloonTip(4000, "Mass 截图", text, icon);
    }

    System.Windows.Forms.Timer NewBalloonTimer()
    {
        var timer = new System.Windows.Forms.Timer { Interval = 8000 };
        timer.Tick += (_, _) => { timer.Stop(); tray.Visible = false; };
        return timer;
    }

    public static void OpenFolder(string? select = null)
    {
        Directory.CreateDirectory(Program.SaveDir);
        Process.Start(new ProcessStartInfo("explorer.exe", select is null ? $"\"{Program.SaveDir}\"" : $"/select,\"{select}\"") { UseShellExecute = true });
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        Native.UnregisterHotKey(Handle, HotkeyId);
        tray.Visible = false;
        tray.Dispose();
        base.OnFormClosed(e);
        Application.Exit();
    }
}

/// <summary>「Alt+A」「Ctrl+Shift+F1」这样的文字 → RegisterHotKey 的修饰键和键码。</summary>
static class Hotkey
{
    public static bool TryParse(string text, out uint mods, out Keys key)
    {
        mods = 0; key = Keys.None;
        foreach (var raw in text.Split('+', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            switch (raw.ToLowerInvariant())
            {
                case "alt": mods |= Native.MOD_ALT; continue;
                case "ctrl" or "control": mods |= Native.MOD_CONTROL; continue;
                case "shift": mods |= Native.MOD_SHIFT; continue;
                case "win": mods |= Native.MOD_WIN; continue;
            }
            if (key != Keys.None) return false;
            if (raw.Length == 1 && char.IsAsciiLetterOrDigit(raw[0])) key = char.IsAsciiDigit(raw[0]) ? Keys.D0 + (raw[0] - '0') : Keys.A + (char.ToUpperInvariant(raw[0]) - 'A');
            else if (!Enum.TryParse(raw, true, out key) || int.TryParse(raw, out _)) return false;
        }
        return key != Keys.None;
    }
}
