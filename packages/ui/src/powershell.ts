/** In single quotes only the quote itself is special. PowerShell takes the curly ones for a quote too. */
const quoted = (text: string) => `'${text.replace(/['‘’‚‛]/g, "$&$&")}'`;

/** The filter is in double quotes, with the address in single quotes inside it. The first go for PowerShell, the second for Exchange. */
const only = (mailbox: string) => `"PrimarySmtpAddress -eq '${mailbox.replace(/'/g, "''").replace(/[`$"“”„]/g, "`$&")}'"`;

/** A scope belongs to one app: another Rond in the same organisation has a mailbox of its own. Exchange takes 64 characters. */
const scope = (name: string, clientId: string) => quoted(`${name.slice(0, 55)} ${clientId.slice(0, 8)}`);

/**
 * Lets an app send from one mailbox in Microsoft 365, and read it when it does that too. Shows whether it may at the end.
 * `name` is what it is called there. Whoever pastes this again, also for another mailbox, only changes what is not right yet.
 */
export const permissionCommands = (name: string, clientId: string, objectId: string, mailbox: string, reads: boolean) =>
  [
    "Connect-ExchangeOnline",
    `$app = ${quoted(clientId)}; $id = ${quoted(objectId)}; $scope = ${scope(name, clientId)}; $only = ${only(mailbox)}`,
    `if (-not (Get-ServicePrincipal | Where-Object AppId -eq $app)) { New-ServicePrincipal -AppId $app -ObjectId $id -DisplayName ${quoted(name)} | Out-Null }`,
    "if (Get-ManagementScope | Where-Object Name -eq $scope) { Set-ManagementScope $scope -RecipientRestrictionFilter $only } else { New-ManagementScope -Name $scope -RecipientRestrictionFilter $only | Out-Null }",
    `foreach ($role in ${reads ? "'Application Mail.Read', " : ""}'Application Mail.Send') { $has = Get-ManagementRoleAssignment -RoleAssignee $id -ErrorAction SilentlyContinue | Where-Object Role -eq $role; if ($has) { $has | Where-Object CustomResourceScope -ne $scope | ForEach-Object { Set-ManagementRoleAssignment $_.Name -CustomResourceScope $scope } } else { New-ManagementRoleAssignment -App $id -Role $role -CustomResourceScope $scope | Out-Null } }`,
    `Test-ServicePrincipalAuthorization -Identity $id -Resource ${quoted(mailbox)} | Format-Table RoleName, InScope, ScopeType, AllowedResourceScope`,
  ].join("\n");

/** Takes away everything that Exchange knows about the app, also when that was made with a wrong object ID. */
export const removeCommands = (name: string, clientId: string) =>
  [
    "Connect-ExchangeOnline",
    `Get-ServicePrincipal | Where-Object AppId -eq ${quoted(clientId)} | ForEach-Object { $old = $_.ObjectId; Get-ManagementRoleAssignment -RoleAssignee $old | ForEach-Object { Remove-ManagementRoleAssignment $_.Name -Confirm:$false }; Remove-ServicePrincipal $old -Confirm:$false }`,
    `Remove-ManagementScope ${scope(name, clientId)} -Confirm:$false`,
  ].join("\n");
