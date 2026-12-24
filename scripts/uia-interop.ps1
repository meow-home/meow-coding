# Generates the .NET declarations of UI Automation from the type library inside Windows.
# Run by build-desktop-helper.mjs; the C# compiler embeds the result, so it is not shipped.
param([Parameter(Mandatory = $true)] [string] $OutFile)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Reflection;
using System.Reflection.Emit;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

public class UiaInterop : ITypeLibImporterNotifySink
{
    [DllImport("oleaut32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void LoadTypeLibEx(string file, int register, out ITypeLib library);

    public void ReportEvent(ImporterEventKind kind, int code, string message) { }

    public Assembly ResolveRef(object library) { return null; }

    public static void Generate(string output)
    {
        ITypeLib library;
        LoadTypeLibEx(Path.Combine(Environment.SystemDirectory, "UIAutomationCore.dll"), 2, out library);
        Directory.SetCurrentDirectory(Path.GetDirectoryName(output));
        AssemblyBuilder assembly = new TypeLibConverter().ConvertTypeLibToAssembly(
            library, Path.GetFileName(output), TypeLibImporterFlags.None, new UiaInterop(), null, null, "Interop.UIAutomationClient", null);
        assembly.Save(Path.GetFileName(output));
    }
}
'@

[UiaInterop]::Generate($OutFile)
