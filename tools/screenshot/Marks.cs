using System.Drawing.Drawing2D;

namespace MassScreenshot;

/// <summary>选区上画的标注。坐标都是截图像素（= 遮罩窗口坐标），出图时整体平移到选区左上角。</summary>
abstract class Mark
{
    public Color Color { get; init; }
    public float Width { get; init; }
    public abstract void Draw(Graphics g, Func<Bitmap> mosaic);
    public virtual void Drag(Point p) { }
    /// <summary>拖得太短（点一下）就不留。</summary>
    public virtual bool Empty => false;

    protected Pen MakePen() => new(Color, Width) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round };

    protected static Rectangle Box(Point a, Point b) => Rectangle.FromLTRB(Math.Min(a.X, b.X), Math.Min(a.Y, b.Y), Math.Max(a.X, b.X), Math.Max(a.Y, b.Y));
}

sealed class ShapeMark(Point start, bool ellipse) : Mark
{
    readonly Point from = start;
    Point end = start;
    public override void Drag(Point p) => end = p;
    public override bool Empty => Math.Abs(end.X - from.X) < 3 && Math.Abs(end.Y - from.Y) < 3;
    public override void Draw(Graphics g, Func<Bitmap> mosaic)
    {
        using var pen = MakePen();
        pen.LineJoin = LineJoin.Miter;
        var box = Box(from, end);
        if (ellipse) g.DrawEllipse(pen, box); else g.DrawRectangle(pen, box);
    }
}

sealed class ArrowMark(Point start) : Mark
{
    readonly Point from = start;
    Point end = start;
    public override void Drag(Point p) => end = p;
    public override bool Empty => Math.Abs(end.X - from.X) < 4 && Math.Abs(end.Y - from.Y) < 4;
    public override void Draw(Graphics g, Func<Bitmap> mosaic) => Paint(g, from, end, Color, Width);

    /// <summary>实心箭头：线从起点到箭头底部，头是三角形（图标也用它画）。</summary>
    public static void Paint(Graphics g, PointF a, PointF b, Color color, float width)
    {
        float dx = b.X - a.X, dy = b.Y - a.Y, length = MathF.Sqrt(dx * dx + dy * dy);
        if (length < 1) return;
        float ux = dx / length, uy = dy / length;
        var head = Math.Min(Math.Max(10, width * 4.5f), length * 0.6f);
        var half = head * 0.5f;
        var baseX = b.X - ux * head; var baseY = b.Y - uy * head;
        using var pen = new Pen(color, width) { StartCap = LineCap.Round, EndCap = LineCap.Flat };
        g.DrawLine(pen, a.X, a.Y, baseX + ux * 1, baseY + uy * 1);
        using var brush = new SolidBrush(color);
        g.FillPolygon(brush, new[] { b, new PointF(baseX - uy * half, baseY + ux * half), new PointF(baseX + uy * half, baseY - ux * half) });
    }
}

sealed class PenMark(Point start) : Mark
{
    readonly List<Point> points = [start];
    public override void Drag(Point p) { if (points[^1] != p) points.Add(p); }
    public override void Draw(Graphics g, Func<Bitmap> mosaic)
    {
        using var pen = MakePen();
        if (points.Count == 1) { using var b = new SolidBrush(Color); g.FillEllipse(b, points[0].X - Width / 2, points[0].Y - Width / 2, Width, Width); }
        else g.DrawLines(pen, points.ToArray());
    }
}

/// <summary>马赛克：笔刷划过的地方换成整张截图的马赛克版。</summary>
sealed class MosaicMark(Point start) : Mark
{
    readonly List<Point> points = [start];
    public override void Drag(Point p) { if (points[^1] != p) points.Add(p); }
    public override void Draw(Graphics g, Func<Bitmap> mosaic)
    {
        using var path = new GraphicsPath();
        if (points.Count == 1) path.AddEllipse(points[0].X - Width / 2, points[0].Y - Width / 2, Width, Width);
        else { path.AddLines(points.ToArray()); using var pen = MakePen(); path.Widen(pen); }
        var state = g.Save();
        g.SetClip(path, CombineMode.Intersect);
        g.InterpolationMode = InterpolationMode.NearestNeighbor;
        g.DrawImageUnscaled(mosaic(), 0, 0);
        g.Restore(state);
    }

    /// <summary>整张截图的马赛克版（每 block 像素一格，取平均色）。</summary>
    public static Bitmap Pixelate(Bitmap source, int block)
    {
        int w = Math.Max(1, source.Width / block), h = Math.Max(1, source.Height / block);
        using var small = new Bitmap(w, h);
        using (var g = Graphics.FromImage(small)) { g.InterpolationMode = InterpolationMode.HighQualityBilinear; g.DrawImage(source, new Rectangle(0, 0, w, h)); }
        var result = new Bitmap(source.Width, source.Height, System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
        using (var g = Graphics.FromImage(result))
        {
            g.InterpolationMode = InterpolationMode.NearestNeighbor;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            g.DrawImage(small, new Rectangle(0, 0, w * block, h * block));
            // 右边、下边除不尽的一条用原图（太窄，打不打码看不出来）
        }
        return result;
    }
}

sealed class TextMark(Point at, string text, Font font) : Mark
{
    public override void Draw(Graphics g, Func<Bitmap> mosaic) =>
        TextRenderer.DrawText(g, text, font, at, Color, TextFormatFlags.NoPadding | TextFormatFlags.PreserveGraphicsTranslateTransform | TextFormatFlags.PreserveGraphicsClipping);
}

/// <summary>序号标注：实心圆里一个数字，点一下放一个，依次 1、2、3。</summary>
sealed class NumberMark(Point center, int number, float radius) : Mark
{
    public override void Draw(Graphics g, Func<Bitmap> mosaic)
    {
        using var brush = new SolidBrush(Color);
        g.FillEllipse(brush, center.X - radius, center.Y - radius, radius * 2, radius * 2);
        using var font = new Font("Segoe UI", radius * 1.15f, FontStyle.Bold, GraphicsUnit.Pixel);
        var ink = Color.R * 0.299 + Color.G * 0.587 + Color.B * 0.114 > 160 ? Color.Black : Color.White;
        using var text = new SolidBrush(ink);
        using var format = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
        g.DrawString(number.ToString(), font, text, new RectangleF(center.X - radius, center.Y - radius + radius * 0.06f, radius * 2, radius * 2), format);
    }
}
