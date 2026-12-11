# Types one line into the Claude Code voice session's terminal, as if typed
# there, then presses Enter. server.js runs it when the effort is changed in
# the dev site's chat ("/effort high"), which Jonathan asked for on Dec 11:
# only that command, nothing else.
#
# It attaches to the console of the session's process (-TargetPid, server.js's
# parent, claude.exe) and writes key presses into that console's input; no
# window needs to be in front, and nothing is sent anywhere else.
#   powershell -NoProfile -ExecutionPolicy Bypass -File type-into-session.ps1 -TargetPid 1234 -Text "/effort high"
param(
  [Parameter(Mandatory = $true)][int]$TargetPid,
  [Parameter(Mandatory = $true)][string]$Text
)

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class SessionTyper {
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool FreeConsole();
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AttachConsole(uint pid);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool WriteConsoleInputW(IntPtr handle, INPUT_RECORD[] records, uint count, out uint written);

  [StructLayout(LayoutKind.Explicit, CharSet = CharSet.Unicode, Size = 20)]
  public struct INPUT_RECORD {
    [FieldOffset(0)] public ushort EventType;
    [FieldOffset(4)] public KEY_EVENT_RECORD KeyEvent;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct KEY_EVENT_RECORD {
    public int bKeyDown;
    public ushort wRepeatCount;
    public ushort wVirtualKeyCode;
    public ushort wVirtualScanCode;
    public char UnicodeChar;
    public uint dwControlKeyState;
  }

  static INPUT_RECORD Key(char c, ushort vk, bool down) {
    var r = new INPUT_RECORD();
    r.EventType = 1; // KEY_EVENT
    r.KeyEvent.bKeyDown = down ? 1 : 0;
    r.KeyEvent.wRepeatCount = 1;
    r.KeyEvent.wVirtualKeyCode = vk;
    r.KeyEvent.UnicodeChar = c;
    return r;
  }

  public static string Type(uint pid, string text) {
    FreeConsole();
    if (!AttachConsole(pid)) return "attach failed " + Marshal.GetLastWin32Error();
    IntPtr input = CreateFileW("CONIN$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
    if (input == new IntPtr(-1)) { FreeConsole(); return "no console input " + Marshal.GetLastWin32Error(); }
    var keys = new List<INPUT_RECORD>();
    foreach (char c in text) { keys.Add(Key(c, 0, true)); keys.Add(Key(c, 0, false)); }
    keys.Add(Key('\r', 0x0D, true));
    keys.Add(Key('\r', 0x0D, false));
    uint written;
    bool ok = WriteConsoleInputW(input, keys.ToArray(), (uint)keys.Count, out written);
    int error = Marshal.GetLastWin32Error();
    CloseHandle(input);
    FreeConsole();
    return ok ? "ok " + written : "write failed " + error;
  }
}
'@

[SessionTyper]::Type([uint32]$TargetPid, $Text)
