# Run after editing John_Assistant.aseprite in Aseprite: refreshes the app's sprite sheet.
$ase = "C:\Program Files (x86)\Steam\steamapps\common\Aseprite\Aseprite.exe"
$src = (Resolve-Path "$PSScriptRoot\..\..\John_Assistant.aseprite").Path
$out = (Resolve-Path "$PSScriptRoot\..\public").Path
& $ase -b --script-param "src=$src" --script-param "out=$out" --script "$PSScriptRoot\export.lua" | Out-String | Write-Output
Write-Output "Exported john.png and john.json"
