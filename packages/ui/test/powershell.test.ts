import assert from "node:assert/strict";
import { test } from "node:test";
import { permissionCommands, removeCommands } from "../src/powershell.ts";

const CLIENT = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const OBJECT = "11111111-2222-3333-4444-555555555555";

test("the commands that let the app send from one mailbox and read it, also when some of it is there already", () => {
  assert.equal(
    permissionCommands("Rond", CLIENT, OBJECT, "support@example.com", true),
    `Connect-ExchangeOnline
$app = '${CLIENT}'; $id = '${OBJECT}'; $scope = 'Rond aaaaaaaa'; $only = "PrimarySmtpAddress -eq 'support@example.com'"
if (-not (Get-ServicePrincipal | Where-Object AppId -eq $app)) { New-ServicePrincipal -AppId $app -ObjectId $id -DisplayName 'Rond' | Out-Null }
if (Get-ManagementScope | Where-Object Name -eq $scope) { Set-ManagementScope $scope -RecipientRestrictionFilter $only } else { New-ManagementScope -Name $scope -RecipientRestrictionFilter $only | Out-Null }
foreach ($role in 'Application Mail.Read', 'Application Mail.Send') { $has = Get-ManagementRoleAssignment -RoleAssignee $id -ErrorAction SilentlyContinue | Where-Object Role -eq $role; if ($has) { $has | Where-Object CustomResourceScope -ne $scope | ForEach-Object { Set-ManagementRoleAssignment $_.Name -CustomResourceScope $scope } } else { New-ManagementRoleAssignment -App $id -Role $role -CustomResourceScope $scope | Out-Null } }
Test-ServicePrincipalAuthorization -Identity $id -Resource 'support@example.com' | Format-Table RoleName, InScope, ScopeType, AllowedResourceScope`,
  );
  assert.ok(!permissionCommands("Rond", CLIENT, OBJECT, "support@example.com", false).includes("Mail.Read"), "whoever only sends asks for no more than that");
});

test("the commands that make Exchange forget the app", () => {
  assert.equal(
    removeCommands("Rond", CLIENT),
    `Connect-ExchangeOnline
Get-ServicePrincipal | Where-Object AppId -eq '${CLIENT}' | ForEach-Object { $old = $_.ObjectId; Get-ManagementRoleAssignment -RoleAssignee $old | ForEach-Object { Remove-ManagementRoleAssignment $_.Name -Confirm:$false }; Remove-ServicePrincipal $old -Confirm:$false }
Remove-ManagementScope 'Rond aaaaaaaa' -Confirm:$false`,
  );
});

test("nothing in an address or a name gets out of its quotes", () => {
  const commands = (name: string, mailbox: string) => permissionCommands(name, CLIENT, OBJECT, mailbox, true).split("\n");
  const [, values, principal, , , check] = commands("Ron's ‘Rond’", "o'brien@example.com");
  assert.ok(values!.endsWith(`$scope = 'Ron''s ‘‘Rond’’ aaaaaaaa'; $only = "PrimarySmtpAddress -eq 'o''brien@example.com'"`));
  assert.ok(principal!.includes(`-DisplayName 'Ron''s ‘‘Rond’’' `));
  assert.ok(check!.includes(`-Resource 'o''brien@example.com' `));

  const nasty = "a`b$(c)”d\"e@example.com";
  assert.ok(commands("Rond", nasty)[1]!.endsWith("\"PrimarySmtpAddress -eq 'a``b`$(c)`”d`\"e@example.com'\""));
  assert.ok(commands("Rond", nasty)[5]!.includes(`-Resource '${nasty}' `), "in single quotes these are just characters");
});

test("a long name still fits: Exchange takes 64 characters for a scope", () => {
  const [, values] = permissionCommands("R".repeat(100), CLIENT, OBJECT, "support@example.com", true).split("\n");
  assert.equal(values!.match(/\$scope = '(.*?)'/)![1]!.length, 64);
});
