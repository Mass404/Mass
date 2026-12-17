namespace MassScreenshot;

/// <summary>
/// 钉图：截好的图钉在屏幕上，总在最前。拖动挪位置，滚轮缩放，双击 / Esc 关掉，右键：复制、保存、原始大小、关闭。
/// </summary>
sealed class PinForm : Form
{
    static readonly List<PinForm> open = [];
    public static bool IsPin(IntPtr handle) => open.Any(p => p.IsHandleCreated && p.Handle == handle);

    readonly Bitmap image;
    float zoom = 1;
    Point grab;
    bool dragging;

    public PinForm(Bitmap image, Point at)
    {
        this.image = image;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None;
        DoubleBuffered = true;
        Bounds = new Rectangle(at, image.Size);
        Cursor = Cursors.SizeAll;
        var menu = new ContextMenuStrip();
        menu.Items.Add("复制", null, (_, _) => Clip.Set(image));
        menu.Items.Add("保存", null, (_, _) =>
        {
            try { var path = Clip.SaveFile(image); Host.Current?.Notify($"已保存：{Path.GetFileName(path)}\n点这里打开文件夹", onClick: () => Host.OpenFolder(path)); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Runtime.InteropServices.ExternalException) { MessageBox.Show(this, $"存不进 {Program.SaveDir}：{ex.Message}", "Mass 截图", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        });
        menu.Items.Add("原始大小", null, (_, _) => Zoom(1, new Point(0, 0)));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("关闭（双击 / Esc）", null, (_, _) => Close());
        ContextMenuStrip = menu;
        open.Add(this);
    }

    // 系统阴影，和桌面分得开
    protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ClassStyle |= 0x20000; return p; } }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        Native.SetWindowPos(Handle, Native.HWND_TOPMOST, Left, Top, image.Width, image.Height, Native.SWP_SHOWWINDOW);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.InterpolationMode = zoom < 1 ? System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic : System.Drawing.Drawing2D.InterpolationMode.NearestNeighbor;
        e.Graphics.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.Half;
        e.Graphics.DrawImage(image, ClientRectangle);
        using var pen = new Pen(Color.FromArgb(7, 193, 96));
        e.Graphics.DrawRectangle(pen, 0, 0, ClientSize.Width - 1, ClientSize.Height - 1);
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (e.Button == MouseButtons.Left) { dragging = true; grab = e.Location; }
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        if (dragging) Location = new Point(Left + e.X - grab.X, Top + e.Y - grab.Y);
    }

    protected override void OnMouseUp(MouseEventArgs e) { base.OnMouseUp(e); dragging = false; }

    protected override void OnMouseDoubleClick(MouseEventArgs e) { base.OnMouseDoubleClick(e); if (e.Button == MouseButtons.Left) Close(); }

    protected override void OnMouseWheel(MouseEventArgs e)
    {
        base.OnMouseWheel(e);
        Zoom(Math.Clamp(zoom * (e.Delta > 0 ? 1.1f : 1 / 1.1f), 0.1f, 8f), e.Location);
    }

    /// <summary>缩放，鼠标指着的那一点不动。</summary>
    void Zoom(float to, Point anchor)
    {
        var w = Math.Max(16, (int)(image.Width * to));
        var h = Math.Max(16, (int)(image.Height * to));
        var fx = ClientSize.Width > 0 ? anchor.X / (float)ClientSize.Width : 0;
        var fy = ClientSize.Height > 0 ? anchor.Y / (float)ClientSize.Height : 0;
        zoom = to;
        Bounds = new Rectangle(Left + (int)(anchor.X - fx * w), Top + (int)(anchor.Y - fy * h), w, h);
        Invalidate();
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.KeyCode == Keys.Escape) Close();
        else if (e.KeyCode == Keys.C && e.Control) Clip.Set(image);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        open.Remove(this);
        image.Dispose();
        base.OnFormClosed(e);
    }
}
