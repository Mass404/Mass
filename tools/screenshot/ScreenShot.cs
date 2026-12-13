using System.Drawing.Imaging;

namespace MassScreenshot;

/// <summary>
/// 按下快捷键那一刻的整个桌面（所有显示器拼成的虚拟屏幕，物理像素）和当时看得见的窗口（自动框选用）。
/// 坐标都换成相对虚拟屏幕左上角的（= 图片像素 = 遮罩窗口里的坐标）。
/// </summary>
sealed class ScreenShot : IDisposable
{
    public Rectangle Bounds { get; }
    public Bitmap Image { get; }
    /// <summary>从上到下的窗口框，最后是各个显示器整屏（鼠标停在桌面上就选整个屏幕）。</summary>
    public List<Rectangle> Windows { get; }

    ScreenShot(Rectangle bounds, Bitmap image, List<Rectangle> windows) { Bounds = bounds; Image = image; Windows = windows; }

    public static ScreenShot Take()
    {
        var windows = Native.VisibleWindows();
        var bounds = SystemInformation.VirtualScreen;
        var image = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppPArgb);
        using (var g = Graphics.FromImage(image)) g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size, CopyPixelOperation.SourceCopy);
        var local = windows.Concat(Screen.AllScreens.Select(s => s.Bounds))
            .Select(r => { r.Offset(-bounds.X, -bounds.Y); return Rectangle.Intersect(r, new Rectangle(Point.Empty, bounds.Size)); })
            .Where(r => r.Width >= 8 && r.Height >= 8).ToList();
        return new ScreenShot(bounds, image, local);
    }

    public void Dispose() => Image.Dispose();
}
