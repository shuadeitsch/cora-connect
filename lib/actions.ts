"use server";

import { roleAllows } from "@/lib/role-permissions";
import { canMessageRole, MESSAGING_BLOCKED_MESSAGE } from "@/lib/messaging-access";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  changePassword,
  sendMagicLink,
  sendPasswordReset,
  signInWithPassword,
  signOut,
  signUpWithPassword,
  startGoogleSignIn,
} from "@/lib/auth";
import {
  deleteRoutes,
  deleteCategory,
  deleteCustomField,
  applyUndo,
  deleteHouseholds,
  markContactsRemoved,
  setContactsDeferred,
  dismissDuplicate,
  deleteMember,
  deleteProject,
  deleteRoute,
  deleteVisit,
  removeContactVisitFromContact,
  importContacts,
  importHouseholds,
  mergeContacts,
  readNotifications,
  resetDemoData,
  saveCategory,
  saveOutreachTemplate,
  deleteOutreachTemplate,
  logOutreachSend,
  saveOutreachSender,
  deleteOutreachSender,
  saveOutreachTextSettings,
  saveDomainSender,
  deleteDomainSender,
  disconnectGmailAccount,
  sendOutreachEmail,
  // messaging imported separately

  savePreplannerEntry,
  confirmPreplannerVisit,
  deletePreplannerEntry,
  deletePreplannerEntries,
  markPreplannerScheduled,
  setAccountApproval,
  saveCustomField,
  saveHousehold,
  saveMember,
  resendMemberInvite,
  saveOrganization,
  saveProject,
  saveRoute,
  saveVisit,
  setHouseholdCategories,
  setHouseholdSchedule,
} from "@/lib/repo";
import { assertNotPreview } from "@/lib/preview";
import { attachUnmatched, createFromUnmatched, dismissUnmatched, listUnmatched } from "@/lib/unmatched";
import { summerVisible } from "@/lib/contact-tags";
import { SUMMER_COOKIE, SUMMER_SHOW_FOR_NOW, SUMMER_SHOW_FOR_NOW_MINUTES, summerHiddenUntil, summerModeFrom } from "@/lib/summer";
import { getAppDataAll as getAppData, getCurrentUser } from "@/lib/session";
import { geocodeMany, geocodeText } from "@/lib/geocode";
import { nearestNeighbor } from "@/lib/geo";
import { driveOrder } from "@/lib/drive-order";
import {
  disconnectMessagingChannel,
  loadThreadMessages,
  markThreadRead,
  saveMessagingChannel,
  sendCampaignMessage,
  sendCampaignBatch,
  recordExternalMessage,
} from "@/lib/messaging-repo";
import type {
  ActionResult,
  ApprovalDecision,
  ContactImport,
  CategoryInput,
  FieldInput,
  HouseholdInput,
  MemberInput,
  OrgInput,
  ProjectInput,
  RouteInput,
  UndoPayload,
  VisitInput,
} from "@/lib/types";
import type { CsvHouseholdRow } from "@/lib/csv";

async function actor() {
  return getCurrentUser();
}

async function requireWritable() {
  const gate = await assertNotPreview();
  if (!gate.ok) return gate;
  const user = await getCurrentUser();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return { ok: true as const, user };
}

async function requireMessaging() {
  const gate = await requireWritable();
  if (!gate.ok) return gate;
  if (!canMessageRole(gate.user.role)) return { ok: false as const, error: MESSAGING_BLOCKED_MESSAGE };
  return gate;
}

async function messagingActor() {
  const user = await getCurrentUser();
  if (!user) return { ok: false as const, error: "Sign in again." };
  if (!canMessageRole(user.role)) return { ok: false as const, error: MESSAGING_BLOCKED_MESSAGE };
  return { ok: true as const, user };
}

function refresh<T>(result: ActionResult<T>): ActionResult<T> {
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

export async function signInAction(email: string, password: string) {
  return signInWithPassword(email, password);
}

export async function signUpAction(name: string, email: string, password: string, confirm: string, state?: string, project?: string) {
  return signUpWithPassword(name, email, password, confirm, state, project);
}

export async function sendPasswordResetAction(email: string) {
  return sendPasswordReset(email);
}

export async function changePasswordAction(current: string, next: string, confirm: string) {
  return changePassword(current, next, confirm);
}

export async function sendMagicLinkAction(email: string) {
  return sendMagicLink(email);
}

export async function setAccountApprovalAction(
  id: string,
  decision: ApprovalDecision,
  territory?: { states: string[]; areas: string[] },
  leaderId?: string,
) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await setAccountApproval(user, id, decision, territory, leaderId));
}

export async function googleSignInAction() {
  const result = await startGoogleSignIn();
  if (!result.ok) redirect(`/login?error=${encodeURIComponent(result.error)}`);
}

export async function logoutAction() {
  await signOut();
  redirect("/login");
}

function actionError(error: unknown, fallback: string) {
  const message = error instanceof Error && error.message ? error.message : fallback;
  return { ok: false as const, error: message };
}

export async function saveHouseholdAction(input: HouseholdInput) {
  try {
    const writable = await requireWritable();
    if (!writable.ok) return writable;
    const user = await actor();
    if (!user) return { ok: false as const, error: "Sign in again." };
    return refresh(await saveHousehold(user, input));
  } catch (error) {
    return actionError(error, "Could not save the contact.");
  }
}

export async function deleteHouseholdsAction(ids: string[]) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await deleteHouseholds(user, ids));
}

/** Tag contacts as Not Jewish / Probably doesn't exist (hides from main list). Does not hard-delete. */
export async function markContactsRemovedAction(ids: string[], reason: "not_jewish" | "doesnt_exist") {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await markContactsRemoved(user, ids, reason));
}

/** Defer for Chanukah, or undo it with until = null. */
export async function setContactsDeferredAction(ids: string[], until: string | null) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await setContactsDeferred(user, ids, until));
}

export async function undoAction(undo: UndoPayload) {
  try {
    const writable = await requireWritable();
    if (!writable.ok) return writable;
    const user = await actor();
    if (!user) return { ok: false as const, error: "Sign in again." };
    return refresh(await applyUndo(user, undo));
  } catch (error) {
    return actionError(error, "Could not undo that.");
  }
}

export async function mergeContactsAction(sourceId: string, targetId: string) {
  try {
    const writable = await requireWritable();
    if (!writable.ok) return writable;
    const user = await actor();
    if (!user) return { ok: false as const, error: "Sign in again." };
    return refresh(await mergeContacts(user, sourceId, targetId));
  } catch (error) {
    return actionError(error, "Could not merge those contacts.");
  }
}

export async function dismissDuplicateAction(id: string, otherId?: string | null) {
  try {
    const writable = await requireWritable();
    if (!writable.ok) return writable;
    const user = await actor();
    if (!user) return { ok: false as const, error: "Sign in again." };
    return refresh(await dismissDuplicate(user, id, otherId));
  } catch (error) {
    return actionError(error, "Could not clear that flag.");
  }
}

export async function setScheduleAction(householdId: string, scheduleCategoryId: string) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await setHouseholdSchedule(user, householdId, scheduleCategoryId));
}

export async function setCategoriesAction(householdId: string, categoryIds: string[]) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await setHouseholdCategories(user, householdId, categoryIds));
}

export async function importContactsAction(plan: ContactImport) {
  try {
    const writable = await requireWritable();
    if (!writable.ok) return writable;
    const user = await actor();
    if (!user) return { ok: false as const, error: "Sign in again." };
    return refresh(await importContacts(user, plan));
  } catch (error) {
    return actionError(error, "Import failed.");
  }
}

export async function importHouseholdsAction(rows: CsvHouseholdRow[]) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await importHouseholds(user, rows));
}

export async function saveVisitAction(input: VisitInput) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await saveVisit(user, input));
}

export async function deleteVisitAction(id: string) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await deleteVisit(user, id));
}

export async function removeContactVisitAction(id: string) {
  try {
    const writable = await requireWritable();
    if (!writable.ok) return writable;
    const user = await actor();
    if (!user) return { ok: false as const, error: "Sign in again." };
    return refresh(await removeContactVisitFromContact(user, id));
  } catch (error) {
    return actionError(error, "Could not remove the visit.");
  }
}

export async function saveRouteAction(input: RouteInput) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  // Summer homes hidden by the top-bar button are not on the list the person edited, so they must be kept, not dropped.
  const hideSummer = summerModeFrom((await (await import("next/headers")).cookies()).get(SUMMER_COOKIE)?.value) === "hide";
  return refresh(await saveRoute(user, input, { hideSummer }));
}

export async function deleteRouteAction(id: string) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await deleteRoute(user, id));
}

export async function deleteRoutesAction(ids: string[]) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await deleteRoutes(user, ids));
}

export async function saveMemberAction(input: MemberInput) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await saveMember(user, input));
}

export async function deleteMemberAction(id: string, kind: "member" | "invite") {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await deleteMember(user, id, kind));
}

export async function resendMemberInviteAction(id: string, kind: "member" | "invite") {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await resendMemberInvite(user, id, kind));
}

export async function saveOrganizationAction(input: OrgInput) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await saveOrganization(user, input));
}

export async function saveCategoryAction(input: CategoryInput) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await saveCategory(user, input));
}

export async function deleteCategoryAction(id: string) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await deleteCategory(user, id));
}

export async function saveProjectAction(input: ProjectInput) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await saveProject(user, input));
}

export async function deleteProjectAction(id: string) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await deleteProject(user, id));
}

export async function saveFieldAction(input: FieldInput) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await saveCustomField(user, input));
}

export async function deleteFieldAction(id: string) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await deleteCustomField(user, id));
}

export async function readNotificationsAction() {
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await readNotifications(user));
}

export async function resetDemoAction() {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await resetDemoData(user));
}

/** Map points for contacts with no saved coordinates. Looked up on the fly; nothing is saved. */
export async function geocodeContactsAction(ids: string[]) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;const data = await getAppData();
  if (!data) return { ok: false as const, error: "Sign in again." };
  const wanted = new Set(ids.slice(0, 40));
  const queries = data.households
    .filter((household) => wanted.has(household.id) && (household.lat == null || household.lng == null))
    .map((household) => ({ key: household.id, street: household.street, city: household.city, state: household.state, zip: household.zip }));
  return { ok: true as const, data: await geocodeMany(queries) };
}

/** Saves a new route from picked contacts, ordered by drive time (Google, when configured) or nearest-first from the start point (looked-up points for contacts with no saved coordinates). */
export async function buildRouteAction(input: { name: string; projectId: string; householdIds: string[] }) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  const data = await getAppData();
  if (!data) return { ok: false as const, error: "Sign in again." };
  const wanted = new Set(input.householdIds);
  const picked = data.households.filter((household) => wanted.has(household.id));
  const lookups = await geocodeMany(
    picked
      .filter((household) => household.lat == null || household.lng == null)
      .map((household) => ({ key: household.id, street: household.street, city: household.city, state: household.state, zip: household.zip })),
  );
  const points = picked.map((household) => ({
    id: household.id,
    lat: household.lat ?? lookups[household.id]?.lat ?? null,
    lng: household.lng ?? lookups[household.id]?.lng ?? null,
  }));
  const start = data.org.startLat != null && data.org.startLng != null ? { lat: data.org.startLat, lng: data.org.startLng } : null;
  // Real drive-time order from Google when a key is set; otherwise (or on any error) nearest-first as before.
  const ordered = (await driveOrder(start, points)) ?? nearestNeighbor(start, points);
  return refresh(await saveRoute(user, { name: input.name, projectId: input.projectId, optimized: true, householdIds: ordered }));
}

/** Finds a typed starting point for Start route. Nothing is saved. */
export async function geocodeStartAction(text: string) {
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  const point = await geocodeText(text);
  return point ? { ok: true as const, data: point } : { ok: false as const, error: "Couldn't find that address. Try adding the town and state." };
}

export async function saveOutreachTemplateAction(input: { id?: string; name: string; subject: string; email: string; sms: string }) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await saveOutreachTemplate(user, input));
}

export async function deleteOutreachTemplateAction(id: string) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await deleteOutreachTemplate(user, id));
}

export async function logOutreachSendAction(input: {
  mode: string;
  templateId?: string;
  templateName?: string;
  subject: string;
  body: string;
  recipientCount: number;
  fromAddress?: string;
}) {
  const writable = await requireMessaging();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return logOutreachSend(user, input);
}

export async function saveOutreachSenderAction(input: { id?: string; email: string; isGoogle?: boolean }) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await saveOutreachSender(user, input));
}

export async function deleteOutreachSenderAction(id: string) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await deleteOutreachSender(user, id));
}

export async function saveOutreachTextSettingsAction(input: { textFrom: "sms" | "google_voice"; googleVoiceNumber?: string }) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await saveOutreachTextSettings(user, input));
}

export async function savePreplannerEntryAction(input: {
  id?: string;
  householdId: string;
  reachedDate: string;
  reachedTime: string;
  reachedHow: string | string[];
  followUpHow?: string;
  requestedDate?: string;
  requestedTime?: string;
  notes?: string;
  projectId?: string | null;
  stage?: string;
}) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  if (!roleAllows(user.rolePerms, user.role, "preplanner")) return { ok: false as const, error: "The Pre-planner is turned off for your role." };
  return refresh(await savePreplannerEntry(user, input));
}

export async function deletePreplannerEntryAction(id: string) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  if (!roleAllows(user.rolePerms, user.role, "preplanner")) return { ok: false as const, error: "The Pre-planner is turned off for your role." };
  return refresh(await deletePreplannerEntry(user, id));
}

export async function deletePreplannerEntriesAction(ids: string[]) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  if (!roleAllows(user.rolePerms, user.role, "preplanner")) return { ok: false as const, error: "The Pre-planner is turned off for your role." };
  return refresh(await deletePreplannerEntries(user, ids));
}

export async function markPreplannerScheduledAction(id: string, dayId: string) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  if (!roleAllows(user.rolePerms, user.role, "preplanner")) return { ok: false as const, error: "The Pre-planner is turned off for your role." };
  return refresh(await markPreplannerScheduled(user, id, dayId));
}

export async function confirmPreplannerVisitAction(input: { id: string; requestedDate: string; requestedTime: string; notes?: string }) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  if (!roleAllows(user.rolePerms, user.role, "preplanner")) return { ok: false as const, error: "The Pre-planner is turned off for your role." };
  return refresh(await confirmPreplannerVisit(user, input));
}

export async function saveDomainSenderAction(input: { id?: string; email: string; fromName: string }) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await saveDomainSender(user, input));
}

export async function deleteDomainSenderAction(id: string) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await deleteDomainSender(user, id));
}

export async function disconnectGmailAccountAction(id: string) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await disconnectGmailAccount(user, id));
}

export async function sendOutreachEmailAction(input: {
  method: "gmail" | "resend";
  fromAddress: string;
  fromName?: string;
  gmailAccountId?: string;
  to: string;
  subject: string;
  body: string;
  householdId?: string;
  personId?: string;
  templateId?: string;
  templateName?: string;
}) {
  const writable = await requireMessaging();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await sendOutreachEmail(user, input));
}

export async function saveMessagingChannelAction(input: Parameters<typeof saveMessagingChannel>[1]) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await saveMessagingChannel(user, input));
}

export async function disconnectMessagingChannelAction(id: string) {
  const writable = await requireWritable();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await disconnectMessagingChannel(user, id));
}

export async function sendCampaignMessageAction(input: Parameters<typeof sendCampaignMessage>[1]) {
  const writable = await requireMessaging();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await sendCampaignMessage(user, input));
}

export async function sendCampaignBatchAction(inputs: Parameters<typeof sendCampaignMessage>[1][]) {
  const writable = await requireMessaging();
  if (!writable.ok) return { ok: false as const, error: writable.error };
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  const results = await sendCampaignBatch(user, inputs);
  await refresh({ ok: true });
  return { ok: true as const, results };
}

export async function recordExternalMessageAction(input: Parameters<typeof recordExternalMessage>[1]) {
  const writable = await requireMessaging();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await recordExternalMessage(user, input));
}

export async function listUnmatchedAction() {
  const gate = await messagingActor();
  if (!gate.ok) return gate;
  const user = gate.user;
  return listUnmatched(user);
}

export async function attachUnmatchedAction(input: { id: string; householdId: string; addToContact: boolean }) {
  const writable = await requireMessaging();
  if (!writable.ok) return writable;
  return refresh(await attachUnmatched(writable.user, input));
}

export async function createFromUnmatchedAction(input: { id: string; name: string; projectId: string; state: string; city: string }) {
  const writable = await requireMessaging();
  if (!writable.ok) return writable;
  return refresh(await createFromUnmatched(writable.user, input));
}

export async function dismissUnmatchedAction(id: string) {
  const writable = await requireMessaging();
  if (!writable.ok) return writable;
  return refresh(await dismissUnmatched(writable.user, id));
}

export async function loadThreadMessagesAction(threadId: string) {
  const gate = await messagingActor();
  if (!gate.ok) return gate;
  const user = gate.user;
  return loadThreadMessages(user, threadId);
}

export async function markThreadReadAction(threadId: string) {
  const writable = await requireMessaging();
  if (!writable.ok) return writable;
  const user = await actor();
  if (!user) return { ok: false as const, error: "Sign in again." };
  return refresh(await markThreadRead(user, threadId));
}


export type ContactSearchHit = { id: string; name: string; city: string; state: string; field: string; value: string };

export async function searchContactsAction(query: string): Promise<ContactSearchHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const user = await actor();
  if (!user) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("search_contacts", { p_q: q.slice(0, 80), p_limit: 12 });
  if (error || !Array.isArray(data)) return [];
  const mode = summerModeFrom((await (await import("next/headers")).cookies()).get(SUMMER_COOKIE)?.value);
  let hidden = new Set<string>();
  if (mode !== "all" && data.length) {
    const { data: tagRows } = await supabase.from("households").select("id, tags").in("id", data.map((row: Record<string, unknown>) => String(row.household_id)));
    hidden = new Set((tagRows ?? []).filter((row) => !summerVisible((row.tags as string[] | null) ?? [], mode)).map((row) => String(row.id)));
  }
  return data.filter((row: Record<string, unknown>) => !hidden.has(String(row.household_id))).map((row: Record<string, unknown>) => ({
    id: String(row.household_id),
    name: String(row.name ?? ""),
    city: String(row.city ?? ""),
    state: String(row.state ?? ""),
    field: String(row.field ?? ""),
    value: String(row.value ?? ""),
  }));
}

/** Global Summer homes toggle: all or hide summer homes. Saved in a cookie so it follows him across pages. */
export async function setSummerModeAction(mode: string) {
  const { cookies } = await import("next/headers");
  const value = mode === "hide" ? "hide" : "all";
  const jar = await cookies();
  if (summerHiddenUntil()) {
    // Until after Chanukah summer homes are hidden by default; "All contacts" shows them for a short while only.
    if (value === "all") jar.set(SUMMER_COOKIE, SUMMER_SHOW_FOR_NOW, { path: "/", maxAge: SUMMER_SHOW_FOR_NOW_MINUTES * 60, sameSite: "lax" });
    else jar.delete(SUMMER_COOKIE);
  } else {
    jar.set(SUMMER_COOKIE, value, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  }
  revalidatePath("/", "layout");
  return { ok: true as const, mode: value };
}
