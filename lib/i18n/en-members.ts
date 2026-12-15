/**
 * English members & invites messages — batch 3 (migration 0014).
 * Member operations are cloud-only and online-only; that limit is
 * declared in the panel text itself (members.note), not only in
 * code. Western digits everywhere (D-127).
 */
export const enMembers = {
  "members.title": "Project members",
  "members.note": "Member management is cloud-only: it needs sign-in and a connection, is unavailable offline or in local-only mode, and is not queued for later sync. Changes apply in the cloud immediately and reach other devices on their next sync pull. Until a removed member's device syncs, it may still show the project locally, but cloud access is already denied.",
  "members.notConfigured": "Cloud is not configured on this deployment, so members cannot be managed here.",
  "members.signedOut": "Sign in to see and manage this project's members.",
  "members.notReady": "Members are not available yet: the cloud migration for members and invites (0014) has not been applied. Nothing else is affected.",
  "members.loading": "Loading members…",
  "members.loadError": "Could not load members: {error}",
  "members.empty": "No cloud members found for this project yet. Sync the project to the cloud first, then manage members here.",
  "members.you": "you",
  "members.unknownMember": "Member (profile not recorded yet)",
  "members.readOnlyNote": "Only project admins can invite, change roles, or remove members.",
  "members.inviteTitle": "Invite by email",
  "members.inviteEmail": "Email address",
  "members.inviteRole": "Role",
  "members.inviteSend": "Send invite",
  "members.inviteSending": "Sending…",
  "members.inviteSent": "Invite sent to {email}. They will see it on their dashboard after signing in with that address — no email is sent by SURVEM itself.",
  "members.inviteInvalidEmail": "Enter a valid email address.",
  "members.inviteAlreadyMember": "{email} is already a member of this project.",
  "members.inviteAlreadyPending": "A pending invite for {email} already exists. Revoke it first if you need a different role.",
  "members.pendingTitle": "Pending invites",
  "members.pendingEmpty": "No pending invites.",
  "members.revoke": "Revoke",
  "members.revoked": "Invite for {email} revoked.",
  "members.remove": "Remove",
  "members.removeConfirm": "Confirm remove",
  "members.removed": "Member removed. Their cloud access ends now; their device stops showing the project after its next sync.",
  "members.roleChanged": "Role updated.",
  "members.lastAdminNote": "Last admin — cannot be removed or demoted. Promote another admin first.",
  "members.actionError": "Action failed: {error}",
  "members.auditWarning": "The change was applied, but writing its audit row failed. The change stands; tell a project admin.",
  "invites.bannerTitle": "Project invitations for you",
  "invites.bannerLine": "You were invited to “{project}” as {role}.",
  "invites.accept": "Accept",
  "invites.accepting": "Accepting…",
  "invites.accepted": "You joined “{project}”. Run sync to pull the project onto this device.",
  "invites.alreadyMember": "You were already a member of “{project}”; the invite is closed and your role is unchanged.",
  "invites.acceptError": "Could not accept the invite: {error}",
  "error.inviteNotPending": "invite is no longer pending and cannot change",
  "error.inviteAcceptNoResult": "accept returned no result",
  "error.inviteAcceptNoRole": "accept returned no role",
  "error.membershipChangeRefused": "membership change was refused (not an admin, or already removed)",
} as const;

export type EnMembers = typeof enMembers;
