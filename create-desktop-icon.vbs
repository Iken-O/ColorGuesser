' Run this once (double-click) to put a "ColorGuesser" icon on your Desktop.
' The icon launches play.vbs, which starts the server quietly and opens the game.
Option Explicit

Dim sh, fso, dir, lnk, target
Set sh  = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
target = sh.SpecialFolders("Desktop") & "\ColorGuesser.lnk"

Set lnk = sh.CreateShortcut(target)
lnk.TargetPath       = "wscript.exe"
lnk.Arguments        = """" & dir & "\play.vbs"""
lnk.WorkingDirectory = dir
lnk.IconLocation     = dir & "\icon.ico"
lnk.Description       = "ColorGuesser"
lnk.WindowStyle      = 1
lnk.Save

MsgBox "Created a 'ColorGuesser' icon on your Desktop." & vbCrLf & _
       "Double-click it to play.", 64, "ColorGuesser"
