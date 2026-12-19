param([string]$Root, [ValidateSet("on","off","check")][string]$Mode)
$ErrorActionPreference = "Stop"
$Root = (Resolve-Path -LiteralPath $Root).Path
if (!(Test-Path -LiteralPath (Join-Path $Root ".git") -PathType Leaf)) { throw "Expected a linked checkout" }
$acl = [IO.Directory]::GetAccessControl($Root)
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$rights = [Security.AccessControl.FileSystemRights]"WriteData,AppendData,Delete,DeleteSubdirectoriesAndFiles"
$rule = [Security.AccessControl.FileSystemAccessRule]::new($sid,$rights,"ContainerInherit,ObjectInherit","None","Deny")
$denies = @($acl.GetAccessRules($true,$false,[Security.Principal.SecurityIdentifier]) | Where-Object { $_.IdentityReference -eq $sid -and $_.AccessControlType -eq "Deny" })
if ($denies.Count -and ($denies.Count -ne 1 -or $denies[0].FileSystemRights -ne $rights -or $denies[0].InheritanceFlags -ne $rule.InheritanceFlags)) { throw "Unexpected deny ACL, refusing to replace it" }
if ($Mode -eq "check") { if (!$denies.Count) { throw "Missing protection" }; return }
if ($Mode -eq "on" -and !$denies.Count) { $acl.AddAccessRule($rule) }
elseif ($Mode -eq "off" -and $denies.Count) { $acl.RemoveAccessRuleSpecific($rule) }
else { return }
[IO.Directory]::SetAccessControl($Root, $acl)
