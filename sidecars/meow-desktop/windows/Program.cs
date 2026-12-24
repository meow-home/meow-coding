using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;

[assembly: AssemblyTitle("Meow Coding desktop helper")]
[assembly: AssemblyProduct("Meow Coding")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace MeowDesktop
{
    static class Program
    {
        const int ProtocolVersion = 2;

        static readonly Dictionary<string, Func<Params, object>> Methods = new Dictionary<string, Func<Params, object>>
        {
            { "hello", p => new Dictionary<string, object> { { "protocol", ProtocolVersion } } },
            { "apps.installed", Apps.Installed },
            { "app.launch", Apps.Launch },
            { "windows.list", Windows.List },
            { "window.capture", Capture.Run },
            { "window.elements", Elements.List },
            { "window.invoke", Actions.Invoke },
            { "window.setText", Actions.SetText },
            { "window.key", Actions.Key },
            { "window.scroll", Actions.Scroll },
            { "window.menu", Actions.Menu },
            { "window.overlay", Overlay.Place },
            { "window.activate", Screen.Activate },
            { "windows.hide", Screen.Hide },
            { "windows.restore", Screen.Restore },
            { "screen.state", Screen.State },
            { "screen.capture", Screen.Capture },
            { "control.start", Input.Start },
            { "control.stop", Input.Stop },
            { "input.mouse", Input.Mouse },
            { "input.key", Input.Key },
            { "input.text", Input.Type }
        };

        static StreamWriter output;

        [MTAThread]
        static void Main()
        {
            // Before any window call: otherwise Windows reports scaled coordinates.
            Native.SetProcessDpiAwarenessContext(new IntPtr(-4));

            var utf8 = new UTF8Encoding(false);
            var input = new StreamReader(Console.OpenStandardInput(), utf8);
            output = new StreamWriter(Console.OpenStandardOutput(), utf8) { AutoFlush = true, NewLine = "\n" };
            var requests = new BlockingCollection<string>();

            var worker = new Thread(() =>
            {
                foreach (var line in requests.GetConsumingEnumerable()) Write(Protocol.Handle(line, Methods));
            });
            // Actions run on threads of their own, which is only safe with UI Automation outside an STA.
            worker.SetApartmentState(ApartmentState.MTA);
            worker.IsBackground = true;
            worker.Start();

            string next;
            while ((next = input.ReadLine()) != null)
            {
                if (next.Length > 0) requests.Add(next);
            }
            // Meow closed the pipe or died. Do not wait for a call that may hang.
            Input.Release();
            Environment.Exit(0);
        }

        /// <summary>Tells Meow something it did not ask for.</summary>
        public static void Emit(string name)
        {
            Write("{\"event\":\"" + name + "\"}");
        }

        static void Write(string line)
        {
            lock (Methods) output.WriteLine(line);
        }
    }
}
