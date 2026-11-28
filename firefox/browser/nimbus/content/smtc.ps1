# Bridges Windows' global media sessions (Spotify, other players) to Nimbus.
# Writes one JSON line whenever something changes; reads one JSON command per line.
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
# PowerShell can't cast WinRT streams, but reflection can, so stream reads go through it.
$asStream = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [Type[]]@([Windows.Storage.Streams.IInputStream]))
$contentType = [Windows.Storage.Streams.IContentTypeProvider].GetProperty('ContentType')

$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]

function Await($op, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  if (-not $task.Wait(4000)) { return $null }
  return $task.Result
}

# Our own media sessions are skipped; the browser shows those itself. Comma separated.
$skips = @()
if ($args.Count -gt 0) { $skips = @($args[0] -split ',' | Where-Object { $_ }) }
$manager = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
if (-not $manager) { '{"error":"unavailable"}'; exit 1 }

$art = @{}
$last = ''
# Console.In blocks even on ReadLineAsync, so read the raw stream instead.
$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput())
$pending = $stdin.ReadLineAsync()
$beat = 0

function Read-Thumb($props) {
  if (-not $props.Thumbnail) { return $null }
  try {
    $stream = Await ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    if (-not $stream) { return $null }
    $type = $contentType.GetValue($stream)
    if (-not $type -or -not $type.StartsWith('image/')) { $type = 'image/png' }
    $net = $asStream.Invoke($null, @($stream))
    $mem = New-Object System.IO.MemoryStream
    $net.CopyTo($mem)
    $net.Dispose()
    if ($mem.Length -eq 0 -or $mem.Length -gt 4000000) { return $null }
    return "data:$type;base64," + [Convert]::ToBase64String($mem.ToArray())
  } catch { return $null }
}

function Find-Session($id) {
  foreach ($s in $manager.GetSessions()) { if ($s.SourceAppUserModelId -eq $id) { return $s } }
  return $null
}

while ($true) {
  if ($pending.IsCompleted) {
    $line = $pending.Result
    if ($null -eq $line) { exit 0 }
    try {
      $cmd = $line | ConvertFrom-Json
      $s = Find-Session $cmd.id
      if ($s) {
        switch ($cmd.action) {
          'toggle' { $null = Await ($s.TryTogglePlayPauseAsync()) ([bool]) }
          'play' { $null = Await ($s.TryPlayAsync()) ([bool]) }
          'pause' { $null = Await ($s.TryPauseAsync()) ([bool]) }
          'next' { $null = Await ($s.TrySkipNextAsync()) ([bool]) }
          'prev' { $null = Await ($s.TrySkipPreviousAsync()) ([bool]) }
          'seekto' { $null = Await ($s.TryChangePlaybackPositionAsync([long]([double]$cmd.value * 10000000))) ([bool]) }
        }
      }
    } catch {}
    $pending = $stdin.ReadLineAsync()
  }

  $out = @()
  foreach ($s in $manager.GetSessions()) {
    $id = $s.SourceAppUserModelId
    if ($skips | Where-Object { $id -like "*$_*" }) { continue }
    $props = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    if (-not $props -or -not $props.Title) { continue }
    $info = $s.GetPlaybackInfo()
    $tl = $s.GetTimelineProperties()
    $playing = $info.PlaybackStatus -eq 'Playing'
    $pos = $tl.Position.TotalSeconds
    if ($playing -and $tl.LastUpdatedTime.Year -gt 2000) {
      $pos += ([DateTimeOffset]::UtcNow - $tl.LastUpdatedTime).TotalSeconds
    }
    $dur = $tl.EndTime.TotalSeconds - $tl.StartTime.TotalSeconds
    $key = "$id|$($props.Title)|$($props.Artist)"
    # Apps often publish the artwork a moment after the title, so retry a few times.
    $thumb = $null
    $tries = if ($art.ContainsKey($key)) { $art[$key] } else { 0 }
    if ($tries -ge 0 -and $tries -lt 6) {
      $thumb = Read-Thumb $props
      $art[$key] = if ($thumb) { -1 } else { $tries + 1 }
    }
    $c = $info.Controls
    $out += [ordered]@{
      id = $id
      title = $props.Title
      artist = $props.Artist
      album = $props.AlbumTitle
      playing = $playing
      position = [math]::Round($pos, 2)
      duration = [math]::Round($dur, 2)
      next = $c.IsNextEnabled
      prev = $c.IsPreviousEnabled
      seek = $c.IsPlaybackPositionEnabled
      art = $thumb
    }
  }
  $json = ConvertTo-Json -InputObject @($out) -Compress -Depth 4
  $sig = ($json -replace '"position":[0-9.]+', '') -replace '"art":"[^"]*"', ''
  $beat++
  if ($sig -ne $last -or $json.Contains('"art":"data') -or $beat -ge 7) {
    $last = $sig
    $beat = 0
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
  }
  Start-Sleep -Milliseconds 700
}
