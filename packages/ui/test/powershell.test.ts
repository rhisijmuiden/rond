import assert from "node:assert/strict";
import { test } from "node:test";
import { otherMailboxCommand, permissionCommands } from "../src/powershell.ts";

const CLIENT = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const OBJECT = "11111111-2222-3333-4444-555555555555";

test("the commands that let the app send from one mailbox", () => {
  assert.equal(
    permissionCommands("Rond", CLIENT, OBJECT, "support@example.com"),
    `Connect-ExchangeOnline
New-ServicePrincipal -AppId '${CLIENT}' -ObjectId '${OBJECT}' -DisplayName 'Rond'
New-ManagementScope -Name 'Rond aaaaaaaa' -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'support@example.com'"
New-ManagementRoleAssignment -App '${OBJECT}' -Role 'Application Mail.Send' -CustomResourceScope 'Rond aaaaaaaa'
Test-ServicePrincipalAuthorization -Identity '${OBJECT}' -Resource 'support@example.com'`,
  );
  assert.equal(otherMailboxCommand("Rond", CLIENT, "help@example.com"), `Set-ManagementScope 'Rond aaaaaaaa' -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'help@example.com'"`);
});

test("nothing in an address or a name gets out of its quotes", () => {
  const [, principal, scope, , check] = permissionCommands("Ron's ‘Rond’", CLIENT, OBJECT, "o'brien@example.com").split("\n");
  assert.ok(principal!.endsWith(`-DisplayName 'Ron''s ‘‘Rond’’'`));
  assert.equal(scope, `New-ManagementScope -Name 'Ron''s ‘‘Rond’’ aaaaaaaa' -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'o''brien@example.com'"`);
  assert.ok(check!.endsWith(`-Resource 'o''brien@example.com'`));

  const nasty = "a`b$(c)”d\"e@example.com";
  assert.ok(otherMailboxCommand("Rond", CLIENT, nasty).endsWith("\"PrimarySmtpAddress -eq 'a``b`$(c)`”d`\"e@example.com'\""));
  assert.ok(permissionCommands("Rond", CLIENT, OBJECT, nasty).endsWith(`-Resource '${nasty}'`), "in single quotes these are just characters");
});
