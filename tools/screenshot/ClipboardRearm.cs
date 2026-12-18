using System.Diagnostics;
using System.Runtime.InteropServices;

namespace MassScreenshot;

/// <summary>
/// 键鼠共享的剪贴板回传（--clipboard-rearm --parent Mass 进程号），逻辑和参数照搬工作台的 ClipboardRearm.cs。
/// Deskflow 客户端（MSWindowsComputer::onClipboardChange）只在剪贴板从「带 Deskflow Ownership 标记」变成「别的程序写的」时
/// 才告诉服务端「我这边复制了」；用户第一次复制后标记没了，之后再复制都不算，直到服务端又往这台写一次剪贴板。
/// 这里盯着剪贴板：用户复制、Deskflow 处理完以后，把那个空标记格式加回去（内容不动），下一次复制又能被看到。
/// 什么时候跑由 Mass 决定（这台是 client 且 deskflow-core 跑着时起，该停时杀掉）；Mass 没了自己退。
/// </summary>
static class ClipboardRearm
{
    static readonly TimeSpan settle = TimeSpan.FromMilliseconds(600);   // 等 Deskflow 先处理完这次复制（它要看到「标记没了」才会发）

    public static int Run(string parentId)
    {
        if (!int.TryParse(parentId, out var id)) return 1;
        Process parent;
        try { parent = Process.GetProcessById(id); }
        catch (ArgumentException) { return 0; }   // Mass 已经不在了
        var format = RegisterClipboardFormat("Deskflow Ownership");
        if (format == 0) return 1;
        var window = CreateWindowEx(0, "STATIC", "ClipboardRearm", 0, 0, 0, 0, 0, new IntPtr(-3), IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);   // HWND_MESSAGE
        // 一起来先打一次标记（Mass 在 Deskflow 连上时起它）：Deskflow 刚起时当「剪贴板不是我的」，
        // 不打的话用户第一次复制它不报，要第二次才传得过去（12-18 用户碰到「客机复制不过来」）
        if (parent.WaitForExit(1000)) return 0;
        Mark(window, format);
        uint seen = GetClipboardSequenceNumber();
        uint changedAt = 0;
        var changedTime = DateTime.MinValue;
        while (!parent.WaitForExit(200))
        {
            var seq = GetClipboardSequenceNumber();
            if (seq != seen) { seen = seq; changedAt = seq; changedTime = DateTime.Now; continue; }
            if (changedAt == 0 || seq != changedAt || DateTime.Now - changedTime < settle) continue;
            changedAt = 0;
            if (IsClipboardFormatAvailable(format)) continue;          // Deskflow 自己写的，不用管
            if (Mark(window, format)) seen = GetClipboardSequenceNumber();
        }
        return 0;
    }

    /// <summary>不清空剪贴板，只加一个 1 字节的 Deskflow Ownership 格式。</summary>
    static bool Mark(IntPtr window, uint format)
    {
        for (var i = 0; i < 5; i++)
        {
            if (OpenClipboard(window))
            {
                try
                {
                    var data = GlobalAlloc(0x0002 /* GMEM_MOVEABLE */, (UIntPtr)1);
                    if (data == IntPtr.Zero) return false;
                    if (SetClipboardData(format, data) != IntPtr.Zero) return true;
                    GlobalFree(data);
                    return false;
                }
                finally { CloseClipboard(); }
            }
            Thread.Sleep(50);   // 别的程序正开着剪贴板
        }
        return false;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] static extern bool IsClipboardFormatAvailable(uint format);
    [DllImport("user32.dll", SetLastError = true)] static extern bool OpenClipboard(IntPtr owner);
    [DllImport("user32.dll")] static extern bool CloseClipboard();
    [DllImport("user32.dll")] static extern IntPtr SetClipboardData(uint format, IntPtr data);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint flags, UIntPtr bytes);
    [DllImport("kernel32.dll")] static extern IntPtr GlobalFree(IntPtr mem);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr CreateWindowEx(int exStyle, string className, string name, int style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
}
