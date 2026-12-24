using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Web.Script.Serialization;

namespace MeowDesktop
{
    /// <summary>A failure with a code from `DriverErrorCode` in driver-protocol.ts.</summary>
    class Failure : Exception
    {
        public readonly string Code;

        public Failure(string code, string message) : base(message)
        {
            Code = code;
        }
    }

    class Params
    {
        readonly IDictionary<string, object> values;

        public Params(IDictionary<string, object> values)
        {
            this.values = values;
        }

        public bool Has(string key)
        {
            object value;
            return values.TryGetValue(key, out value) && value != null;
        }

        public string Text(string key)
        {
            var value = Get(key) as string;
            if (value == null) throw new Failure("invalid", key + " must be text");
            return value;
        }

        public int Int(string key)
        {
            try
            {
                return (int)Math.Round(Convert.ToDouble(Get(key)));
            }
            catch (Exception)
            {
                throw new Failure("invalid", key + " must be a number");
            }
        }

        public bool Flag(string key)
        {
            return Has(key) && true.Equals(Get(key));
        }

        public Params Child(string key)
        {
            var value = Get(key) as IDictionary<string, object>;
            if (value == null) throw new Failure("invalid", key + " must be an object");
            return new Params(value);
        }

        public string[] Texts(string key)
        {
            var value = Get(key) as IEnumerable;
            if (value == null) throw new Failure("invalid", key + " must be a list");
            return value.Cast<object>().Select(Convert.ToString).ToArray();
        }

        public IntPtr Window(string key = "windowId")
        {
            long handle;
            if (!long.TryParse(Text(key), out handle)) throw new Failure("invalid", key + " is not valid");
            var window = new IntPtr(handle);
            if (!Native.IsWindow(window)) throw new Failure("gone", "the window is closed");
            return window;
        }

        object Get(string key)
        {
            if (!Has(key)) throw new Failure("invalid", key + " is missing");
            return values[key];
        }
    }

    static class Protocol
    {
        static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };

        public static string Handle(string line, Dictionary<string, Func<Params, object>> methods)
        {
            object id = null;
            try
            {
                var request = (IDictionary<string, object>)Json.DeserializeObject(line);
                id = request["id"];
                Func<Params, object> method;
                if (!methods.TryGetValue((string)request["method"], out method)) throw new Failure("invalid", "unknown method");
                var result = method(new Params((IDictionary<string, object>)request["params"]));
                return Json.Serialize(new Dictionary<string, object> { { "id", id }, { "ok", true }, { "result", result } });
            }
            catch (Failure failure)
            {
                return Error(id, failure.Code, failure.Message);
            }
            catch (Exception error)
            {
                return Error(id, "failed", error.GetType().Name + ": " + error.Message);
            }
        }

        public static Dictionary<string, object> Rect(Rectangle r)
        {
            return new Dictionary<string, object> { { "x", r.X }, { "y", r.Y }, { "width", r.Width }, { "height", r.Height } };
        }

        public static Dictionary<string, object> Size(Size s)
        {
            return new Dictionary<string, object> { { "width", s.Width }, { "height", s.Height } };
        }

        static string Error(object id, string code, string message)
        {
            return Json.Serialize(new Dictionary<string, object>
            {
                { "id", id },
                { "ok", false },
                { "error", new Dictionary<string, object> { { "code", code }, { "message", message } } }
            });
        }
    }
}
