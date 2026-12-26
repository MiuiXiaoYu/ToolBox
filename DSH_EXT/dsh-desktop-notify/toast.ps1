# Show one Windows native toast through the WinRT ToastNotificationManager --
# the same underlying API the Electron main process uses for its own
# notifications. ASCII only on purpose: Windows PowerShell 5.1 decodes a
# BOM-less script with the ANSI code page.
#
# The text arrives through the environment as one JSON object so arbitrary
# Unicode payloads need no command-line quoting:
#
#   DSH_TOAST_PAYLOAD = {
#     "title":    string,   # bold first line
#     "body":     string,   # second line
#     "appId":    string,   # registered AppUserModelID; names the toast source
#     "targetPid": number,  # > 0: the app window process, i.e. enable the focus gate
#     "tag":      string,   # optional <=16 char tag, so equal tags replace
#     "launch":   string,   # optional URI; the click activates it as a protocol
#     "sessionId": string,  # the task this toast is about
#     "activeSessionId": string, # the task the page reports it is showing
#     "notifyFocusedOthers": bool # while focused, still notify for another task
#   }
#
# stdout is a single status token for the caller's trace log:
#   SHOWN | SKIP:focused | SKIP:current-task | ERROR:<type>:<message>
# Exit codes: 0 shown or skipped, 1 toast failure, 2 malformed payload.

[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Write-Status {
    param([string] $Text)
    [Console]::Out.WriteLine($Text)
}

function ConvertTo-XmlText {
    param([string] $Text)
    if ($null -eq $Text) { return '' }
    return [System.Security.SecurityElement]::Escape($Text)
}

try {
    $raw = [Environment]::GetEnvironmentVariable('DSH_TOAST_PAYLOAD')
    if ([string]::IsNullOrWhiteSpace($raw)) {
        Write-Status 'ERROR:payload-missing'
        exit 2
    }

    $payload = $raw | ConvertFrom-Json

    $title = [string] $payload.title
    $body = [string] $payload.body
    $appId = [string] $payload.appId
    $tag = [string] $payload.tag
    $launch = [string] $payload.launch
    $sessionId = [string] $payload.sessionId
    $activeSessionId = [string] $payload.activeSessionId
    $notifyFocusedOthers = $false
    if ($null -ne $payload.notifyFocusedOthers) { $notifyFocusedOthers = [bool] $payload.notifyFocusedOthers }
    $targetPid = 0
    if ($null -ne $payload.targetPid) { $targetPid = [int] $payload.targetPid }

    if ([string]::IsNullOrWhiteSpace($appId)) { $appId = 'com.deepseek.dsh' }
    if ([string]::IsNullOrWhiteSpace($title)) { $title = 'DeepSeek Harness' }

    # Focus gate: the Electron main process owns the application window, so a
    # foreground window whose owning process is the Harness window process means
    # the user is already in the app. While focused, a toast about the very task on
    # screen is pointless, and one about a different task is optional.
    if ($targetPid -gt 0) {
        Add-Type -Namespace DshToast -Name Win32 -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr hWnd, out uint lpdwProcessId);
'@
        $window = [DshToast.Win32]::GetForegroundWindow()
        $foregroundPid = 0
        if ($window -ne [System.IntPtr]::Zero) {
            [void] [DshToast.Win32]::GetWindowThreadProcessId($window, [ref] $foregroundPid)
        }
        if ($foregroundPid -eq $targetPid) {
            if (-not $notifyFocusedOthers) {
                Write-Status 'SKIP:focused'
                exit 0
            }
            # Unknown ids count as the task on screen: staying quiet is the safer
            # default when the page has not reported what it is showing.
            if ([string]::IsNullOrWhiteSpace($sessionId) -or [string]::IsNullOrWhiteSpace($activeSessionId) -or $sessionId -eq $activeSessionId) {
                Write-Status 'SKIP:current-task'
                exit 0
            }
        }
    }

    # The toast is built from XML rather than the ToastText02 template because only
    # the XML carries the launch contract: `launch` is the URI handed back on a
    # click, and `activationType="protocol"` makes Windows resolve it through the
    # registered protocol handler instead of looking for an app activation CLSID
    # (which this application does not register for third-party toasts).
    $activation = ''
    if (-not [string]::IsNullOrWhiteSpace($launch)) {
        $activation = ' launch="' + (ConvertTo-XmlText $launch) + '" activationType="protocol"'
    }
    $xml = '<toast' + $activation + '>' +
        '<visual><binding template="ToastText02">' +
        '<text id="1">' + (ConvertTo-XmlText $title) + '</text>' +
        '<text id="2">' + (ConvertTo-XmlText $body) + '</text>' +
        '</binding></visual>' +
        '</toast>'

    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
    # Windows PowerShell 5.1 needs each WinRT projection loaded before its types
    # can be constructed; the toast manager projection does not include this one.
    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType = WindowsRuntime] | Out-Null
    $document = New-Object Windows.Data.Xml.Dom.XmlDocument
    $document.LoadXml($xml)

    $toast = [Windows.UI.Notifications.ToastNotification]::new($document)
    if (-not [string]::IsNullOrWhiteSpace($tag)) { $toast.Tag = $tag }

    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)

    Write-Status 'SHOWN'
    exit 0
}
catch {
    Write-Status ('ERROR:' + $_.Exception.GetType().Name + ':' + $_.Exception.Message)
    exit 1
}
