using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Linq;
using System.Runtime.InteropServices;

namespace MeowDesktop
{
    static class Capture
    {
        public static object Run(Params p)
        {
            var window = p.Window();
            if (Native.IsIconic(window)) throw new Failure("minimized", "the window is minimized");

            using (var picture = Shoot(window))
            {
                var bounds = Native.WindowRect(window);
                var whole = new Rectangle(Point.Empty, picture.Size);
                var region = Relative(Native.VisibleRect(window), bounds);
                if (p.Has("region"))
                {
                    var r = p.Child("region");
                    region = new Rectangle(r.Int("x"), r.Int("y"), r.Int("width"), r.Int("height"));
                }
                region.Intersect(whole);
                if (region.Width <= 0 || region.Height <= 0) throw new Failure("invalid", "the region is outside the window");

                var size = Write(picture, region, p);

                // The title bar and border are drawn even when the content never was.
                var content = Rectangle.Intersect(region, Relative(Native.ClientRect(window), bounds));
                return new Dictionary<string, object>
                {
                    { "image", Protocol.Size(size) },
                    { "window", Protocol.Size(picture.Size) },
                    { "region", Protocol.Rect(region) },
                    { "blank", content.Width > 0 && content.Height > 0 && IsSingleColor(picture, content) }
                };
            }
        }

        /// <summary>Saves a part of the picture, scaled as the parameters say. Returns its size.</summary>
        public static Size Write(Bitmap picture, Rectangle region, Params p)
        {
            var size = Fit(region.Size, p.Int("maxLongEdge"), p.Int("maxPixels"));
            using (var image = Scale(picture, region, size)) Save(image, p.Text("path"), p.Int("quality"));
            return size;
        }

        /// <summary>The whole window as it draws itself, whatever covers it on the screen.</summary>
        public static Bitmap Shoot(IntPtr window)
        {
            var size = Native.WindowRect(window).Size;
            if (size.Width <= 0 || size.Height <= 0) throw new Failure("failed", "the window has no size");
            var picture = new Bitmap(size.Width, size.Height, PixelFormat.Format32bppRgb);
            using (var graphics = Graphics.FromImage(picture))
            {
                var dc = graphics.GetHdc();
                var drawn = Native.PrintWindow(window, dc, Native.PwRenderFullContent);
                graphics.ReleaseHdc(dc);
                if (drawn) return picture;
            }
            picture.Dispose();
            throw new Failure("failed", "the window could not be captured");
        }

        public static int[] Pixels(Bitmap picture, Rectangle area)
        {
            var data = picture.LockBits(area, ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
            try
            {
                var pixels = new int[area.Width * area.Height];
                for (var y = 0; y < area.Height; y++)
                {
                    Marshal.Copy(data.Scan0 + y * data.Stride, pixels, y * area.Width, area.Width);
                }
                return pixels;
            }
            finally
            {
                picture.UnlockBits(data);
            }
        }

        static Rectangle Relative(Rectangle area, Rectangle window)
        {
            area.Offset(-window.X, -window.Y);
            return area;
        }

        /// <summary>Same rule as fitImage in image-fit.ts.</summary>
        static Size Fit(Size size, int maxLongEdge, int maxPixels)
        {
            var scale = Math.Min(1.0, Math.Min(
                (double)maxLongEdge / Math.Max(size.Width, size.Height),
                Math.Sqrt(maxPixels / ((double)size.Width * size.Height))));
            return new Size(Math.Max(1, (int)(size.Width * scale)), Math.Max(1, (int)(size.Height * scale)));
        }

        static Bitmap Scale(Bitmap picture, Rectangle region, Size size)
        {
            var image = new Bitmap(size.Width, size.Height, PixelFormat.Format24bppRgb);
            using (var graphics = Graphics.FromImage(image))
            {
                graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
                graphics.DrawImage(picture, new Rectangle(Point.Empty, size), region, GraphicsUnit.Pixel);
            }
            return image;
        }

        static void Save(Bitmap image, string path, int quality)
        {
            var jpeg = ImageCodecInfo.GetImageEncoders().First(codec => codec.FormatID == ImageFormat.Jpeg.Guid);
            using (var parameters = new EncoderParameters(1))
            {
                parameters.Param[0] = new EncoderParameter(Encoder.Quality, (long)quality);
                image.Save(path, jpeg, parameters);
            }
        }

        static bool IsSingleColor(Bitmap picture, Rectangle area)
        {
            // The unused fourth byte is not always the same.
            var pixels = Pixels(picture, area);
            var first = pixels[0] & 0xFFFFFF;
            return pixels.All(pixel => (pixel & 0xFFFFFF) == first);
        }
    }
}
