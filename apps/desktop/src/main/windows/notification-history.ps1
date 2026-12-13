# The process only receives fixed operations, Aster's app ID, a toast ID and XML on stdin.
$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime] | Out-Null
[Windows.UI.Notifications.ToastNotification,Windows.UI.Notifications,ContentType=WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom.XmlDocument,ContentType=WindowsRuntime] | Out-Null
$manager = [Windows.UI.Notifications.ToastNotificationManager]::GetDefault()
$group = 'aster-conversations'
while ($null -ne ($line = [Console]::ReadLine())) {
  $status = 'fallback'
  try {
    $request = ConvertFrom-Json -InputObject $line
    $appId = $request.appId
    if ($appId -notin @('com.agent.workbench', 'com.agent.workbench.development')) { throw 'Invalid Aster identity' }
    $tag = ([Guid]::Parse($request.id)).ToString()
    if ($request.operation -eq 'remove') {
      [Windows.UI.Notifications.ToastNotificationManager]::History.Remove($tag, $group, $appId)
      $status = 'removed'
    } elseif ($request.operation -eq 'store') {
      $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId)
      if ([string]$notifier.Setting -ne 'Enabled') {
        $status = 'disabled'
      } elseif ($null -ne $manager.NotificationMode) {
        $doc = [Windows.Data.Xml.Dom.XmlDocument]::new()
        $doc.LoadXml([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($request.xml)))
        $toast = [Windows.UI.Notifications.ToastNotification]::new($doc)
        $toast.Tag = $tag
        $toast.Group = $group
        $toast.SuppressPopup = $true
        $notifier.Show($toast)
        $status = if ([string]$manager.NotificationMode -eq 'Unrestricted') { 'banner' } else { 'quiet' }
      }
    }
  } catch {
    $status = 'fallback'
  }
  [Console]::WriteLine($status)
}
