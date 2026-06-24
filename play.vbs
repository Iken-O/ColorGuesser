' ColorGuesser launcher (no console window).
' Starts the local server if it isn't running yet, waits until it
' responds, then opens the game in the default browser.
Option Explicit

Dim sh, fso, dir, i
Set sh  = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir

Const URL    = "http://localhost:8787/"
Const PROBE  = "http://localhost:8787/api/stats"

If Not ServerUp() Then
  ' Launch "node server.js" hidden; NO_OPEN=1 keeps the server from
  ' opening the browser itself (this script does it once it is ready).
  sh.Run "cmd /c set NO_OPEN=1&& node server.js", 0, False
  ' Wait up to ~20s for it to come up.
  For i = 1 To 80
    WScript.Sleep 250
    If ServerUp() Then Exit For
  Next
End If

sh.Run URL, 1, False

Function ServerUp()
  On Error Resume Next
  Dim x
  Set x = CreateObject("MSXML2.XMLHTTP")
  x.Open "GET", PROBE, False
  x.Send
  ServerUp = (Err.Number = 0) And (x.Status = 200)
  On Error GoTo 0
End Function
