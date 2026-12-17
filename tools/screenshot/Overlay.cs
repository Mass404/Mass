using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace MassScreenshot;

/// <summary>
/// 截图遮罩：盖住整个虚拟屏幕的一个窗口，底下是冻结的截图（变暗），选区里是原图。
/// 没选区时鼠标停在哪个窗口上就框哪个，单击选它；拖动拉出新选区。有选区后能拖动、拉边，下面一排工具。
/// 回车 / 双击 / ✓ 复制；Esc 退出；右键：有选区就重选，没有就退出。
/// </summary>
sealed class Overlay : Form
{
    enum Tool { None, Rect, Ellipse, Arrow, Pen, Text, Mosaic, Number }
    enum Drag { None, Create, Move, Resize, Mark }
    [Flags] enum Edge { None = 0, L = 1, T = 2, R = 4, B = 8 }
    sealed record Button(string Id, string Tip, Rectangle Box);

    static readonly Color[] Colors = [Color.FromArgb(242, 60, 60), Color.FromArgb(255, 196, 0), Color.FromArgb(46, 189, 89), Color.FromArgb(30, 136, 229), Color.White, Color.FromArgb(40, 40, 40)];
    static readonly Color Accent = Color.FromArgb(7, 193, 96);
    // 上次用的颜色、粗细，下次截图接着用
    static int colorIndex, sizeIndex = 1;

    readonly ScreenShot shot;
    readonly Bitmap dimmed;
    Bitmap? mosaic;
    readonly float s;   // 界面缩放（这个窗口所在显示器的 DPI / 96）
    readonly List<Mark> marks = [];

    Rectangle sel;          // 选区（截图坐标），Width == 0 表示还没有
    Rectangle hover;        // 没选区时鼠标下的窗口
    Drag drag;
    Point down, moveOffset;
    Edge resizing;
    bool moved;
    Mark? current;
    Tool tool;
    List<Button> buttons = [];
    string? hot;            // 鼠标下的按钮
    TextBox? editor;

    bool HasSel => sel.Width > 0 && sel.Height > 0;

    // 给 Mass 聊天截的（--capture）：✓ 不进剪贴板，写进这个文件；没有钉图和保存
    readonly string? output;
    public bool Captured { get; private set; }

    public Overlay(ScreenShot shot, string? output = null)
    {
        this.output = output;
        this.shot = shot;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None;
        KeyPreview = true;
        DoubleBuffered = true;
        Bounds = shot.Bounds;
        Cursor = Cursors.Cross;
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.Opaque, true);
        s = DeviceDpi / 96f;
        dimmed = new Bitmap(shot.Image.Width, shot.Image.Height, PixelFormat.Format32bppPArgb);
        using (var g = Graphics.FromImage(dimmed))
        {
            g.DrawImageUnscaled(shot.Image, 0, 0);
            using var shade = new SolidBrush(Color.FromArgb(110, 0, 0, 0));
            g.FillRectangle(shade, 0, 0, dimmed.Width, dimmed.Height);
        }
        hover = WindowAt(PointToLocal(Cursor.Position));
    }

    Point PointToLocal(Point screen) => new(screen.X - shot.Bounds.X, screen.Y - shot.Bounds.Y);

    // 一个窗口跨几个不同 DPI 的显示器：不让系统按 DPI 缩放窗口（坐标全是物理像素）
    protected override void WndProc(ref Message m)
    {
        if (m.Msg == Native.WM_DPICHANGED) { m.Result = IntPtr.Zero; return; }
        base.WndProc(ref m);
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        Native.SetWindowPos(Handle, Native.HWND_TOPMOST, shot.Bounds.X, shot.Bounds.Y, shot.Bounds.Width, shot.Bounds.Height, Native.SWP_SHOWWINDOW);
        Activate();
        Native.SetForegroundWindow(Handle);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        dimmed.Dispose();
        mosaic?.Dispose();
        base.OnFormClosed(e);
    }

    Rectangle WindowAt(Point p) => shot.Windows.FirstOrDefault(r => r.Contains(p));
    Rectangle ScreenOf(Rectangle r)
    {
        var screen = Screen.FromRectangle(new Rectangle(r.X + shot.Bounds.X, r.Y + shot.Bounds.Y, Math.Max(1, r.Width), Math.Max(1, r.Height))).Bounds;
        screen.Offset(-shot.Bounds.X, -shot.Bounds.Y);
        return screen;
    }

    // ------------------------------------------------------------------ 画

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.CompositingMode = CompositingMode.SourceCopy;
        g.InterpolationMode = InterpolationMode.NearestNeighbor;
        g.DrawImage(dimmed, e.ClipRectangle, e.ClipRectangle, GraphicsUnit.Pixel);
        var shown = HasSel ? sel : drag == Drag.Create ? Rectangle.Empty : hover;
        if (shown.Width > 0) g.DrawImage(shot.Image, shown, shown, GraphicsUnit.Pixel);
        g.CompositingMode = CompositingMode.SourceOver;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        if (!HasSel)
        {
            if (shown.Width > 0) { using var pen = new Pen(Accent, 3 * s) { Alignment = PenAlignment.Inset }; g.DrawRectangle(pen, shown); }
            DrawSize(g, shown);
            if (shown.Width == 0) DrawHint(g);
            return;
        }
        var state = g.Save();
        g.SetClip(sel);
        foreach (var mark in marks) mark.Draw(g, Mosaic);
        current?.Draw(g, Mosaic);
        g.Restore(state);
        g.SmoothingMode = SmoothingMode.None;
        using (var pen = new Pen(Accent, Math.Max(1, s))) g.DrawRectangle(pen, sel.X, sel.Y, sel.Width - 1, sel.Height - 1);
        if (tool == Tool.None && drag != Drag.Mark)
        {
            using var brush = new SolidBrush(Accent);
            var h = (int)(5 * s);
            foreach (var p in HandlePoints()) g.FillRectangle(brush, p.X - h / 2, p.Y - h / 2, h, h);
        }
        g.SmoothingMode = SmoothingMode.AntiAlias;
        DrawSize(g, sel);
        if (drag is Drag.None or Drag.Mark) DrawToolbar(g);
    }

    Bitmap Mosaic() => mosaic ??= MosaicMark.Pixelate(shot.Image, Math.Max(8, (int)(10 * s)));

    void DrawHint(Graphics g)
    {
        var screen = ScreenOf(new Rectangle(PointToLocal(Cursor.Position), new Size(1, 1)));
        Pill(g, "拖动选区域 · 单击选窗口 · Esc 退出", new Point(screen.X + screen.Width / 2, screen.Y + (int)(40 * s)), center: true);
    }

    void DrawSize(Graphics g, Rectangle r)
    {
        if (r.Width == 0) return;
        var y = r.Y - (int)(26 * s);
        if (y < ScreenOf(r).Y) y = r.Y + (int)(4 * s);
        Pill(g, $"{r.Width} × {r.Height}", new Point(r.X + (r.Y - (int)(26 * s) < ScreenOf(r).Y ? (int)(4 * s) : 0), y), center: false);
    }

    void Pill(Graphics g, string text, Point at, bool center)
    {
        using var font = new Font("Microsoft YaHei UI", 12 * s, GraphicsUnit.Pixel);
        var size = TextRenderer.MeasureText(g, text, font, Size.Empty, TextFormatFlags.NoPadding);
        var box = new Rectangle(center ? at.X - size.Width / 2 - (int)(8 * s) : at.X, at.Y, size.Width + (int)(16 * s), size.Height + (int)(8 * s));
        using var bg = new SolidBrush(Color.FromArgb(200, 20, 20, 20));
        using var path = Rounded(box, 4 * s);
        g.FillPath(bg, path);
        TextRenderer.DrawText(g, text, font, new Point(box.X + (int)(8 * s), box.Y + (int)(4 * s)), Color.White, TextFormatFlags.NoPadding);
    }

    static GraphicsPath Rounded(Rectangle r, float radius)
    {
        var d = radius * 2;
        var path = new GraphicsPath();
        path.AddArc(r.X, r.Y, d, d, 180, 90);
        path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    // ------------------------------------------------------------------ 工具栏

    static readonly (string Id, string Tip)[] Items =
    [
        ("rect", "矩形"), ("ellipse", "椭圆"), ("arrow", "箭头"), ("pen", "画笔"), ("text", "文字"), ("mosaic", "马赛克"), ("number", "序号"),
        ("|", ""), ("undo", "撤销 Ctrl+Z"), ("|", ""),
        ("pin", "钉在屏幕上"), ("save", "保存 Ctrl+S"), ("cancel", "退出 Esc"), ("done", "复制 回车 / 双击"),
    ];

    static readonly (string Id, string Tip)[] CaptureItems =
        [.. Items.Where(i => i.Id is not ("pin" or "save")).Select(i => i.Id == "done" ? (i.Id, "发给 bot 回车 / 双击") : i)];

    Rectangle barBox, optionsBox;

    void LayoutBars()
    {
        buttons = [];
        var items = output is null ? Items : CaptureItems;
        int b = (int)(30 * s), gap = (int)(2 * s), pad = (int)(5 * s), sep = (int)(9 * s);
        var width = pad * 2 + items.Sum(i => i.Id == "|" ? sep : b + gap) - gap;
        var height = b + pad * 2;
        var screen = ScreenOf(sel);
        var x = Math.Clamp(sel.Right - width, screen.X + 2, Math.Max(screen.X + 2, screen.Right - width - 2));
        var below = sel.Bottom + (int)(8 * s);
        var optionsHeight = tool == Tool.None ? 0 : height + (int)(6 * s);
        int y;
        bool up = false;
        if (below + height + optionsHeight <= screen.Bottom) y = below;
        else if (sel.Y - (int)(8 * s) - height - optionsHeight >= screen.Y) { y = sel.Y - (int)(8 * s) - height; up = true; }
        else y = sel.Bottom - height - optionsHeight - (int)(8 * s);
        y = Math.Max(screen.Y + 2, y);
        barBox = new Rectangle(x, y, width, height);
        var cx = x + pad;
        foreach (var (id, tip) in items)
        {
            if (id == "|") { cx += sep; continue; }
            buttons.Add(new Button(id, tip, new Rectangle(cx, y + pad, b, b)));
            cx += b + gap;
        }
        optionsBox = Rectangle.Empty;
        if (tool == Tool.None) return;
        // 二级栏：粗细（三个点）+ 颜色（马赛克没有颜色），对着当前工具按钮
        var colors = tool == Tool.Mosaic ? 0 : Colors.Length;
        var ow = pad * 2 + 3 * (b + gap) + (colors > 0 ? sep + colors * (b + gap) : 0) - gap;
        var toolButton = buttons.First(t => t.Id == ToolId(tool)).Box;
        var ox = Math.Clamp(toolButton.X - pad, screen.X + 2, Math.Max(screen.X + 2, screen.Right - ow - 2));
        var oy = up ? y - (int)(6 * s) - height : y + height + (int)(6 * s);
        optionsBox = new Rectangle(ox, oy, ow, height);
        cx = ox + pad;
        for (var i = 0; i < 3; i++) { buttons.Add(new Button("size" + i, new[] { "细", "中", "粗" }[i], new Rectangle(cx, oy + pad, b, b))); cx += b + gap; }
        cx += sep;
        for (var i = 0; i < colors; i++) { buttons.Add(new Button("color" + i, "颜色", new Rectangle(cx, oy + pad, b, b))); cx += b + gap; }
    }

    static string ToolId(Tool t) => t.ToString().ToLowerInvariant();

    void DrawToolbar(Graphics g)
    {
        LayoutBars();
        using var panel = new SolidBrush(Color.FromArgb(250, 250, 250));
        using var border = new Pen(Color.FromArgb(60, 0, 0, 0));
        foreach (var box in new[] { barBox, optionsBox }.Where(r => r.Width > 0))
        {
            using var path = Rounded(box, 5 * s);
            g.FillPath(panel, path);
            g.DrawPath(border, path);
        }
        using var sepPen = new Pen(Color.FromArgb(40, 0, 0, 0), Math.Max(1, s));
        Button? last = null;
        foreach (var button in buttons)
        {
            if (last is not null && button.Box.X - last.Box.Right > 4 * s && button.Box.Y == last.Box.Y)
            {
                var mid = (button.Box.X + last.Box.Right) / 2;
                g.DrawLine(sepPen, mid, button.Box.Y + 6 * s, mid, button.Box.Bottom - 6 * s);
            }
            last = button;
            var active = button.Id == ToolId(tool) || button.Id == "size" + sizeIndex || button.Id == "color" + colorIndex;
            if (button.Id == hot || active)
            {
                using var path = Rounded(Rectangle.Inflate(button.Box, -(int)s, -(int)s), 4 * s);
                using var bg = new SolidBrush(active ? Color.FromArgb(40, Accent) : Color.FromArgb(22, 0, 0, 0));
                g.FillPath(bg, path);
            }
            DrawIcon(g, button.Id, button.Box, active);
        }
        // 提示文字放在两排工具栏的上面，上面没地方就放下面
        if (hot is not null && buttons.FirstOrDefault(b => b.Id == hot) is { Tip.Length: > 0 } tipped && !tipped.Id.StartsWith("color"))
        {
            var top = optionsBox.Width > 0 ? Math.Min(barBox.Y, optionsBox.Y) : barBox.Y;
            var bottom = optionsBox.Width > 0 ? Math.Max(barBox.Bottom, optionsBox.Bottom) : barBox.Bottom;
            var y = top - (int)(30 * s) >= ScreenOf(barBox).Y ? top - (int)(30 * s) : bottom + (int)(6 * s);
            Pill(g, tipped.Tip, new Point(tipped.Box.X + tipped.Box.Width / 2, y), center: true);
        }
    }

    void DrawIcon(Graphics g, string id, Rectangle box, bool active)
    {
        var ink = active ? Accent : Color.FromArgb(60, 60, 60);
        using var pen = new Pen(ink, 1.6f * s) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round };
        using var brush = new SolidBrush(ink);
        var c = new PointF(box.X + box.Width / 2f, box.Y + box.Height / 2f);
        var r = 8 * s;
        switch (id)
        {
            case "rect": g.DrawRectangle(pen, c.X - r, c.Y - r * 0.75f, r * 2, r * 1.5f); break;
            case "ellipse": g.DrawEllipse(pen, c.X - r, c.Y - r * 0.75f, r * 2, r * 1.5f); break;
            case "arrow": ArrowMark.Paint(g, new PointF(c.X - r * 0.8f, c.Y + r * 0.8f), new PointF(c.X + r * 0.85f, c.Y - r * 0.85f), ink, 1.6f * s); break;
            case "pen": g.DrawBezier(pen, c.X - r, c.Y + r * 0.5f, c.X - r * 0.3f, c.Y - r * 1.4f, c.X + r * 0.2f, c.Y + r * 1.4f, c.X + r, c.Y - r * 0.5f); break;
            case "text":
                g.DrawLine(pen, c.X - r * 0.8f, c.Y - r * 0.8f, c.X + r * 0.8f, c.Y - r * 0.8f);
                g.DrawLine(pen, c.X, c.Y - r * 0.8f, c.X, c.Y + r * 0.85f);
                break;
            case "mosaic":
                var cell = r * 2 / 3;
                for (var i = 0; i < 3; i++) for (var j = 0; j < 3; j++)
                    if ((i + j) % 2 == 0) g.FillRectangle(brush, c.X - r + i * cell, c.Y - r + j * cell, cell, cell);
                g.DrawRectangle(pen, c.X - r, c.Y - r, r * 2, r * 2);
                break;
            case "number":
                g.DrawEllipse(pen, c.X - r, c.Y - r, r * 2, r * 2);
                using (var font = new Font("Segoe UI", r * 1.1f, FontStyle.Bold, GraphicsUnit.Pixel))
                using (var format = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                    g.DrawString("1", font, brush, new RectangleF(c.X - r, c.Y - r + s * 0.5f, r * 2, r * 2), format);
                break;
            case "undo":
                g.DrawArc(pen, c.X - r * 0.7f, c.Y - r * 0.6f, r * 1.6f, r * 1.4f, 200, 250);
                g.FillPolygon(brush, new[] { new PointF(c.X - r * 1.05f, c.Y - r * 0.55f), new PointF(c.X - r * 0.2f, c.Y - r * 0.35f), new PointF(c.X - r * 0.85f, c.Y + r * 0.35f) });
                break;
            case "pin":
                g.DrawRectangle(pen, c.X - r * 0.45f, c.Y - r, r * 0.9f, r * 0.9f);
                g.DrawLine(pen, c.X - r * 0.85f, c.Y - r * 0.1f, c.X + r * 0.85f, c.Y - r * 0.1f);
                g.DrawLine(pen, c.X, c.Y - r * 0.1f, c.X, c.Y + r);
                break;
            case "save":
                g.DrawLine(pen, c.X, c.Y - r, c.X, c.Y + r * 0.3f);
                g.DrawLines(pen, new[] { new PointF(c.X - r * 0.5f, c.Y - r * 0.2f), new PointF(c.X, c.Y + r * 0.3f), new PointF(c.X + r * 0.5f, c.Y - r * 0.2f) });
                g.DrawLines(pen, new[] { new PointF(c.X - r, c.Y + r * 0.2f), new PointF(c.X - r, c.Y + r * 0.9f), new PointF(c.X + r, c.Y + r * 0.9f), new PointF(c.X + r, c.Y + r * 0.2f) });
                break;
            case "cancel":
                using (var red = new Pen(Color.FromArgb(220, 60, 60), 2 * s) { StartCap = LineCap.Round, EndCap = LineCap.Round })
                { g.DrawLine(red, c.X - r * 0.7f, c.Y - r * 0.7f, c.X + r * 0.7f, c.Y + r * 0.7f); g.DrawLine(red, c.X + r * 0.7f, c.Y - r * 0.7f, c.X - r * 0.7f, c.Y + r * 0.7f); }
                break;
            case "done":
                using (var green = new Pen(Accent, 2.4f * s) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
                    g.DrawLines(green, new[] { new PointF(c.X - r * 0.85f, c.Y), new PointF(c.X - r * 0.2f, c.Y + r * 0.65f), new PointF(c.X + r * 0.9f, c.Y - r * 0.6f) });
                break;
            default:
                if (id.StartsWith("size"))
                {
                    var d = (3 + 3.5f * (id[^1] - '0')) * s;
                    using var dot = new SolidBrush(tool == Tool.Mosaic ? ink : Colors[colorIndex] == Color.White ? Color.FromArgb(160, 160, 160) : Colors[colorIndex]);
                    g.FillEllipse(dot, c.X - d / 2, c.Y - d / 2, d, d);
                }
                else if (id.StartsWith("color"))
                {
                    var color = Colors[id[^1] - '0'];
                    using var fill = new SolidBrush(color);
                    var w = 16 * s;
                    g.FillRectangle(fill, c.X - w / 2, c.Y - w / 2, w, w);
                    using var edge = new Pen(Color.FromArgb(90, 0, 0, 0), Math.Max(1, s * 0.8f));
                    g.DrawRectangle(edge, c.X - w / 2, c.Y - w / 2, w, w);
                }
                break;
        }
    }

    void Press(string id)
    {
        CommitText();
        switch (id)
        {
            case "undo": Undo(); break;
            case "pin": Pin(); break;
            case "save": Save(); break;
            case "cancel": Close(); break;
            case "done": Copy(); break;
            default:
                if (id.StartsWith("size")) sizeIndex = id[^1] - '0';
                else if (id.StartsWith("color")) colorIndex = id[^1] - '0';
                else { var picked = Enum.Parse<Tool>(id, true); tool = tool == picked ? Tool.None : picked; }
                break;
        }
        Invalidate();
    }

    // ------------------------------------------------------------------ 鼠标

    Point[] HandlePoints()
    {
        int l = sel.Left, t = sel.Top, r = sel.Right - 1, b = sel.Bottom - 1, mx = (l + r) / 2, my = (t + b) / 2;
        return [new(l, t), new(mx, t), new(r, t), new(r, my), new(r, b), new(mx, b), new(l, b), new(l, my)];
    }

    Edge EdgeAt(Point p)
    {
        if (!HasSel) return Edge.None;
        var tol = (int)(6 * s);
        if (!Rectangle.Inflate(sel, tol, tol).Contains(p)) return Edge.None;
        var e = Edge.None;
        if (Math.Abs(p.X - sel.Left) <= tol) e |= Edge.L; else if (Math.Abs(p.X - sel.Right) <= tol) e |= Edge.R;
        if (Math.Abs(p.Y - sel.Top) <= tol) e |= Edge.T; else if (Math.Abs(p.Y - sel.Bottom) <= tol) e |= Edge.B;
        return e;
    }

    static Cursor CursorFor(Edge e) => e switch
    {
        Edge.L | Edge.T or Edge.R | Edge.B => Cursors.SizeNWSE,
        Edge.R | Edge.T or Edge.L | Edge.B => Cursors.SizeNESW,
        Edge.L or Edge.R => Cursors.SizeWE,
        _ => Cursors.SizeNS,
    };

    Button? ButtonAt(Point p) => HasSel && drag == Drag.None ? buttons.FirstOrDefault(b => b.Box.Contains(p)) : null;
    bool OnBars(Point p) => HasSel && (barBox.Contains(p) || optionsBox.Contains(p));

    Point Clamp(Point p) => new(Math.Clamp(p.X, 0, shot.Image.Width), Math.Clamp(p.Y, 0, shot.Image.Height));
    Point ClampToSel(Point p) => new(Math.Clamp(p.X, sel.Left, sel.Right - 1), Math.Clamp(p.Y, sel.Top, sel.Bottom - 1));

    float StrokeWidth => new[] { 2f, 4f, 7f }[sizeIndex] * s;

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (e.Button != MouseButtons.Left) return;
        var p = e.Location;
        if (ButtonAt(p) is { } button) { Press(button.Id); return; }
        if (OnBars(p)) return;
        var hadText = editor is not null;
        CommitText();
        down = p;
        moved = false;
        if (!HasSel) { drag = Drag.Create; return; }
        if (tool != Tool.None && sel.Contains(p))
        {
            var color = Colors[colorIndex];
            switch (tool)
            {
                case Tool.Text: if (!hadText) StartText(p); return;
                case Tool.Number:
                    marks.Add(new NumberMark(p, marks.OfType<NumberMark>().Count() + 1, new[] { 10f, 13f, 17f }[sizeIndex] * s) { Color = color });
                    Invalidate();
                    return;
            }
            current = tool switch
            {
                Tool.Rect => new ShapeMark(p, false) { Color = color, Width = StrokeWidth },
                Tool.Ellipse => new ShapeMark(p, true) { Color = color, Width = StrokeWidth },
                Tool.Arrow => new ArrowMark(p) { Color = color, Width = StrokeWidth },
                Tool.Pen => new PenMark(p) { Color = color, Width = StrokeWidth },
                _ => new MosaicMark(p) { Width = new[] { 14f, 26f, 44f }[sizeIndex] * s },
            };
            drag = Drag.Mark;
            Invalidate();
            return;
        }
        var edge = tool == Tool.None ? EdgeAt(p) : Edge.None;
        if (edge != Edge.None) { drag = Drag.Resize; resizing = edge; }
        else if (sel.Contains(p) && tool == Tool.None) { drag = Drag.Move; moveOffset = new Point(p.X - sel.X, p.Y - sel.Y); }
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        var p = e.Location;
        switch (drag)
        {
            case Drag.Create:
                if (Math.Abs(p.X - down.X) > 3 || Math.Abs(p.Y - down.Y) > 3) moved = true;
                if (moved) { var q = Clamp(p); sel = Rectangle.FromLTRB(Math.Min(down.X, q.X), Math.Min(down.Y, q.Y), Math.Max(down.X, q.X), Math.Max(down.Y, q.Y)); }
                Invalidate();
                return;
            case Drag.Move:
                sel.Location = new Point(Math.Clamp(p.X - moveOffset.X, 0, shot.Image.Width - sel.Width), Math.Clamp(p.Y - moveOffset.Y, 0, shot.Image.Height - sel.Height));
                Invalidate();
                return;
            case Drag.Resize:
                ResizeTo(Clamp(p));
                Invalidate();
                return;
            case Drag.Mark:
                current?.Drag(tool == Tool.Mosaic || tool == Tool.Pen ? p : ClampToSel(p));
                Invalidate();
                return;
        }
        if (!HasSel)
        {
            var w = WindowAt(p);
            if (w != hover) { hover = w; Invalidate(); }
            Cursor = Cursors.Cross;
            return;
        }
        var id = ButtonAt(p)?.Id;
        if (id != hot) { hot = id; Invalidate(); }
        if (OnBars(p)) { Cursor = Cursors.Default; return; }
        var edge = tool == Tool.None ? EdgeAt(p) : Edge.None;
        Cursor = edge != Edge.None ? CursorFor(edge)
            : sel.Contains(p) ? tool == Tool.None ? Cursors.SizeAll : tool == Tool.Text ? Cursors.IBeam : Cursors.Cross
            : Cursors.Default;
    }

    void ResizeTo(Point p)
    {
        int l = sel.Left, t = sel.Top, r = sel.Right, b = sel.Bottom;
        if (resizing.HasFlag(Edge.L)) l = p.X;
        if (resizing.HasFlag(Edge.R)) r = p.X;
        if (resizing.HasFlag(Edge.T)) t = p.Y;
        if (resizing.HasFlag(Edge.B)) b = p.Y;
        // 拉过头翻过来：换成对面那条边接着拉
        if (l > r) { (l, r) = (r, l); resizing ^= Edge.L | Edge.R; }
        if (t > b) { (t, b) = (b, t); resizing ^= Edge.T | Edge.B; }
        sel = Rectangle.FromLTRB(l, t, Math.Max(r, l + 1), Math.Max(b, t + 1));
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        if (e.Button == MouseButtons.Right)
        {
            if (editor is not null) { CancelText(); return; }
            if (drag != Drag.None) return;
            if (HasSel) { sel = Rectangle.Empty; marks.Clear(); tool = Tool.None; hover = WindowAt(e.Location); Invalidate(); }
            else Close();
            return;
        }
        if (e.Button != MouseButtons.Left) return;
        switch (drag)
        {
            case Drag.Create:
                if (!moved) sel = hover;   // 单击：选鼠标下的窗口（桌面上就是整个屏幕）
                if (sel.Width < 2 || sel.Height < 2) sel = Rectangle.Empty;
                break;
            case Drag.Mark:
                if (current is { Empty: false }) marks.Add(current);
                current = null;
                break;
        }
        drag = Drag.None;
        Invalidate();
    }

    protected override void OnMouseDoubleClick(MouseEventArgs e)
    {
        base.OnMouseDoubleClick(e);
        if (e.Button == MouseButtons.Left && HasSel && tool == Tool.None && sel.Contains(e.Location) && !OnBars(e.Location)) Copy();
    }

    // ------------------------------------------------------------------ 键盘

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (editor is not null)
        {
            if (e.KeyCode == Keys.Escape) { CancelText(); e.Handled = e.SuppressKeyPress = true; }
            else if (e.KeyCode == Keys.Enter && !e.Shift) { CommitText(); e.Handled = e.SuppressKeyPress = true; }
            return;
        }
        switch (e.KeyCode)
        {
            case Keys.Escape: Close(); break;
            case Keys.Enter: Copy(); break;
            case Keys.Z when e.Control: Undo(); break;
            case Keys.C when e.Control: Copy(); break;
            case Keys.S when e.Control: Save(); break;
            case Keys.Left or Keys.Right or Keys.Up or Keys.Down when HasSel:
                // 方向键挪 1 像素，Shift + 方向键改大小
                int dx = e.KeyCode == Keys.Left ? -1 : e.KeyCode == Keys.Right ? 1 : 0, dy = e.KeyCode == Keys.Up ? -1 : e.KeyCode == Keys.Down ? 1 : 0;
                sel = e.Shift ? new Rectangle(sel.X, sel.Y, Math.Max(1, sel.Width + dx), Math.Max(1, sel.Height + dy)) : sel with { X = Math.Clamp(sel.X + dx, 0, shot.Image.Width - sel.Width), Y = Math.Clamp(sel.Y + dy, 0, shot.Image.Height - sel.Height) };
                Invalidate();
                break;
            default: return;
        }
        e.Handled = true;
    }

    protected override bool IsInputKey(Keys keyData) => (keyData & Keys.KeyCode) is Keys.Left or Keys.Right or Keys.Up or Keys.Down || base.IsInputKey(keyData);

    void Undo()
    {
        if (marks.Count > 0) marks.RemoveAt(marks.Count - 1);
        Invalidate();
    }

    // ------------------------------------------------------------------ 文字

    Font TextFont() => new("Microsoft YaHei UI", new[] { 16f, 24f, 36f }[sizeIndex] * s, GraphicsUnit.Pixel);

    void StartText(Point p)
    {
        var font = TextFont();
        editor = new TextBox
        {
            Multiline = true, BorderStyle = BorderStyle.None, Font = font, ForeColor = Colors[colorIndex],
            BackColor = Colors[colorIndex].GetBrightness() > 0.8f ? Color.FromArgb(90, 90, 90) : Color.FromArgb(250, 250, 250),
            Location = new Point(p.X, p.Y - font.Height / 2), WordWrap = false, ImeMode = ImeMode.On,
        };
        Fit();
        editor.TextChanged += (_, _) => Fit();
        Controls.Add(editor);
        editor.Focus();
    }

    void Fit()
    {
        if (editor is null) return;
        var size = TextRenderer.MeasureText(editor.Text.Length == 0 ? "字" : editor.Text + "字", editor.Font, Size.Empty, TextFormatFlags.NoPadding);
        editor.Size = new Size(Math.Min(size.Width + 4, Math.Max(40, sel.Right - editor.Left)), size.Height + 2);
    }

    void CommitText()
    {
        if (editor is null) return;
        var box = editor;
        editor = null;
        if (box.Text.Trim().Length > 0) marks.Add(new TextMark(new Point(box.Left + 1, box.Top), box.Text.TrimEnd(), box.Font) { Color = box.ForeColor });
        Controls.Remove(box);
        box.Dispose();
        Focus();
        Invalidate();
    }

    void CancelText()
    {
        if (editor is null) return;
        Controls.Remove(editor);
        editor.Dispose();
        editor = null;
        Focus();
        Invalidate();
    }

    /// <summary>--preview：不弹窗，摆一个选区、各种标注、工具栏，把遮罩画面和出图存下来（看界面用）。</summary>
    public static void Preview(ScreenShot shot, string output)
    {
        using var overlay = new Overlay(shot);
        var w = shot.Image.Width; var h = shot.Image.Height;
        overlay.sel = new Rectangle(w / 4, h / 5, w / 2, h / 2);
        var o = overlay.sel.Location;
        Point At(int x, int y) => new(o.X + x, o.Y + y);
        var s = overlay.s;
        overlay.marks.Add(new ShapeMark(At(40, 40), false) { Color = Colors[0], Width = 4 * s });
        overlay.marks[^1].Drag(At(260, 160));
        overlay.marks.Add(new ShapeMark(At(300, 40), true) { Color = Colors[1], Width = 4 * s });
        overlay.marks[^1].Drag(At(480, 160));
        overlay.marks.Add(new ArrowMark(At(60, 320)) { Color = Colors[2], Width = 4 * s });
        overlay.marks[^1].Drag(At(240, 200));
        var pen = new PenMark(At(300, 300)) { Color = Colors[3], Width = 4 * s };
        for (var i = 0; i < 40; i++) pen.Drag(At(300 + i * 5, 300 + (int)(20 * Math.Sin(i / 4.0))));
        overlay.marks.Add(pen);
        var mosaic = new MosaicMark(At(560, 60)) { Width = 26 * s };
        for (var i = 0; i < 30; i++) mosaic.Drag(At(560 + i * 6, 60 + i * 3));
        overlay.marks.Add(mosaic);
        overlay.marks.Add(new NumberMark(At(560, 260), 1, 13 * s) { Color = Colors[0] });
        overlay.marks.Add(new NumberMark(At(610, 260), 2, 13 * s) { Color = Colors[1] });
        overlay.marks.Add(new TextMark(At(60, 380), "文字标注 Text 123", overlay.TextFont()) { Color = Colors[0] });
        overlay.tool = Tool.Rect;
        overlay.hot = "save";
        using var frame = new Bitmap(w, h);
        using (var g = Graphics.FromImage(frame)) overlay.OnPaint(new PaintEventArgs(g, new Rectangle(0, 0, w, h)));
        frame.Save(output, ImageFormat.Png);
        using var result = overlay.Render();
        result.Save(Path.ChangeExtension(output, ".result.png"), ImageFormat.Png);
    }

    // ------------------------------------------------------------------ 出图

    Bitmap Render()
    {
        CommitText();
        var image = new Bitmap(sel.Width, sel.Height, PixelFormat.Format32bppArgb);
        using var g = Graphics.FromImage(image);
        g.DrawImage(shot.Image, new Rectangle(0, 0, sel.Width, sel.Height), sel, GraphicsUnit.Pixel);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TranslateTransform(-sel.X, -sel.Y);
        foreach (var mark in marks) mark.Draw(g, Mosaic);
        return image;
    }

    void Copy()
    {
        if (!HasSel) return;
        using var image = Render();
        if (output is null) Clip.Set(image);
        else
        {
            try
            {
                image.Save(output + ".part", ImageFormat.Png);
                File.Move(output + ".part", output, true);
                Captured = true;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ExternalException)
            {
                MessageBox.Show(this, $"存不下这张图：{ex.Message}", "Mass 截图", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
        }
        Close();
    }

    void Save()
    {
        if (!HasSel) return;
        if (output is not null) { Copy(); return; }
        using var image = Render();
        try
        {
            var path = Clip.SaveFile(image);
            Clip.Set(image);
            Close();
            Host.Current?.Notify($"已保存（也复制了）：{Path.GetFileName(path)}\n点这里打开文件夹", onClick: () => Host.OpenFolder(path));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ExternalException)
        {
            MessageBox.Show(this, $"存不进 {Program.SaveDir}：{ex.Message}", "Mass 截图", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    void Pin()
    {
        if (!HasSel || output is not null) return;
        var image = Render();
        var at = new Point(sel.X + shot.Bounds.X, sel.Y + shot.Bounds.Y);
        Close();
        new PinForm(image, at).Show();
    }
}

/// <summary>剪贴板和存文件。</summary>
static class Clip
{
    public static void Set(Bitmap image)
    {
        var data = new DataObject();
        data.SetImage(image);
        // 有的程序（浏览器、设计软件）认 PNG 格式，透明度和颜色更准
        var png = new MemoryStream();
        image.Save(png, ImageFormat.Png);
        data.SetData("PNG", false, png);
        try { Clipboard.SetDataObject(data, true, 10, 50); }
        catch (ExternalException) { Host.Current?.Notify("剪贴板被别的程序占着，没复制上", ToolTipIcon.Warning); }
    }

    public static string SaveFile(Bitmap image)
    {
        Directory.CreateDirectory(Program.SaveDir);
        var name = $"截图_{DateTime.Now:yyyyMMdd_HHmmss}";
        var path = Path.Combine(Program.SaveDir, name + ".png");
        for (var i = 2; File.Exists(path); i++) path = Path.Combine(Program.SaveDir, $"{name}-{i}.png");
        image.Save(path, ImageFormat.Png);
        return path;
    }
}
