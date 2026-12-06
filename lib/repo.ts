import "server-only";
import type { CsvHouseholdRow } from "@/lib/csv";
import { parseContactTags } from "@/lib/contact-tags";
import { CONTACT_PROJECTS, OWNER_EMAIL, contactInTerritory, normalizeActivity, normalizeState, parseHouseholdReaction } from "@/lib/constants";
import { parseVisitStatus } from "@/lib/visit-status";
import { defaultVisitedBy } from "@/lib/visited";
import { importWrites, planImport } from "@/lib/import-plan";
import { DEMO_PASSWORD } from "@/lib/demo-accounts";
import { hiddenReason, planRouteSave } from "@/lib/route-hidden";
import { todayIso } from "@/lib/format";
import { geocodeAddress } from "@/lib/geo";
import { newId } from "@/lib/ids";
import { allowedHouseholdIds, canEditContact, canMarkNotDuplicate, viewerPermissions } from "@/lib/model";
import { hashPassword } from "@/lib/password";
import { loadDatabase } from "@/lib/session";
import { loadDemo, persistDemo, resetDemo } from "@/lib/store";
import { isSupabaseMode } from "@/lib/supabase/server";
import { sendInviteEmail } from "@/lib/auth";
import {
  setBochurAdminApproval,
  markAllRead,
  patchHousehold,
  removeCategory,
  removeField,
  removeHousehold,
  removeContactVisit,
  setContactVisitRemoved,
  setVisitLogRemoved,
  setLegacyVisitFields,
  removeInvite,
  removeProfile,
  removeProject,
  removeRoute,
  removeVisit,
  replaceCategories,
  writeCategory,
  writeField,
  writeHousehold,
  writeInvite,
  stampInviteSent,
  stampProfileInvited,
  updatePendingLoginEmail,
  replaceTerritories,
  setProfileAccess,
  writeOrganization,
  writeProfile,
  writeProject,
  writeRoute,
  writeVisit,
  writeContactVisit,
  writeOutreachTemplate,
  removeOutreachTemplate,
  writeOutreachSend,
  writeOutreachSender,
  removeOutreachSender,
  writeOutreachTextSettings,
  writePreplannerEntry,
  removePreplannerEntry,
  moveHouseholdPreplanner,
  writeDomainSender,
  removeDomainSender,
  gmailAccountSecrets,
  deleteGmailAccountRow,
  touchGmailAccount,
  markHouseholdsDeleted,
  moveHouseholdVisits,
  markShliachHidden,
  softDeleteVisits,
  undoImportRows,
  patchHouseholdFlags,
  setNotDuplicatePair,
  householdExists,
} from "@/lib/supabase/write";
import { keepLostMergeValues } from "@/lib/merge-keep";
import { appendNote, parseReachedHow, parseReachedHows, parseStage } from "@/lib/preplanner";
import { parseExtraAddresses } from "@/lib/extra-addresses";
import type {
  ActionResult,
  ContactSnapshot,
  ContactVisit,
  UndoPayload,
  ApprovalDecision,
  Category,
  CategoryInput,
  Database,
  FieldInput,
  ContactImport,
  Household,
  HouseholdInput,
  MemberInput,
  OrgInput,
  OutreachSender,
  OutreachTemplate,
  OutreachTextSettings,
  Person,
  DomainSender,
  PreplannerEntry,
  PreplannerReachedHow,
  TextFromMode,
  ProjectInput,
  Reaction,
  RouteInput,
  User,
  Visit,
  VisitInput,
  VisitStatus,
} from "@/lib/types";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function perms(user: User) {
  return viewerPermissions(user, todayIso());
}

function blank(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed ? trimmed : null;
}

function numberOrNull(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseStatus(value: string): VisitStatus {
  if (value === "completed" || value === "deferred") return value;
  throw new Error("Choose Completed or Deferred.");
}

function visitLogReaction(value: string): Reaction | null {
  const raw = value.trim();
  if (!raw) return null;
  const allowed: Reaction[] = ["happy", "warm", "neutral", "cold", "not_interested"];
  if (allowed.includes(raw as Reaction)) return raw as Reaction;
  const household = parseHouseholdReaction(raw);
  if (!household) throw new Error("Choose a reaction, or leave it blank.");
  if (household === "very_happy") return "happy";
  if (household === "very_cold") return "not_interested";
  return household;
}

function permissionDenied(message: string): boolean {
  return /row-level security|permission denied|42501/i.test(message);
}

function canSeeHousehold(db: Database, user: User, householdId: string) {
  const allowed = allowedHouseholdIds(user, db.routes);
  return !allowed || allowed.has(householdId);
}

function applyDemo(mutator: (db: Database) => void) {
  const db = loadDemo();
  mutator(db);
  persistDemo(db);
}

function territoryOf(owner: User | undefined, self: User) {
  if (owner?.territory?.length) return owner.territory;
  if (self.id === owner?.id || self.leaderId === owner?.id) return self.territory ?? [];
  return [];
}

function householdFromInput(db: Database, actor: User, input: HouseholdInput, existing: Household | undefined): { household: Household; people: Person[]; warning?: string } {
  const name = input.name.trim();
  assert(name, "Enter a name.");
  const phone = (input.people[0]?.phone ?? "").trim();
  const phone2 = (input.people[0]?.phone2 ?? "").trim();
  const phone3 = (input.people[0]?.phone3 ?? "").trim();
  const extraPhones = (input.people[0]?.extraPhones ?? []).map((value) => value.trim()).filter(Boolean);
  const email = (input.people[0]?.email ?? "").trim();
  if (email && !/.+@.+\..+/.test(email)) throw new Error("Check the email address.");
  const self = db.users.find((user) => user.id === actor.id) ?? actor;
  const ownerId = self.role === "admin" ? (blank(input.ownerId) ?? self.id) : (self.leaderId ?? self.id);
  const owner = db.users.find((user) => user.id === ownerId);
  let state = normalizeState(input.state);
  const city = input.city.trim();
  const territory = territoryOf(owner, self);
  if (owner?.role === "shliach" && !state) {
    const first = territory.find((row) => normalizeState(row.state));
    if (first) state = normalizeState(first.state);
  }
  if (owner?.role === "shliach") {
    if (!state) throw new Error("A Cora Connect admin still needs to assign your state before you can add a contact.");
    const inState = territory.some((row) => normalizeState(row.state).toLowerCase() === state.toLowerCase());
    const allowed = contactInTerritory(territory, state, city) || (!city && inState);
    assert(allowed, "That contact is outside the assigned territory.");
  }
  const sharedWithCora = owner?.role === "shliach" ? input.sharedWithCora : true;
  let projectId: string | null = null;
  if (input.projectId.trim()) {
    const project = db.projects.find((item) => item.id === input.projectId);
    const projectOk = Boolean(
      project && ((CONTACT_PROJECTS as readonly string[]).includes(project.name) || project.id === existing?.projectId),
    );
    assert(projectOk, "Choose Summer 5786 or Chanukah 5787.");
    projectId = project?.id ?? null;
  }
  const street = input.street.trim();
  const geocoded = street || city || state ? geocodeAddress(city, state, street) : null;
  const lat = geocoded?.lat ?? existing?.lat ?? null;
  const lng = geocoded?.lng ?? existing?.lng ?? null;
  const id = existing?.id ?? (input.id?.trim() || newId());
  const tags = parseContactTags(input.tags).tags;
  const customFields: Record<string, string> = {};
  for (const field of db.customFields) {
    customFields[field.id] = (input.customFields[field.id] ?? "").trim();
  }
  const existingPeople = db.people.filter((person) => person.householdId === id);
  const personId = input.people.find((person) => person.id)?.id || existingPeople[0]?.id || newId();
  const prior = existingPeople.find((person) => person.id === personId) ?? existingPeople[0];
  const people = [{
    id: personId,
    householdId: id,
    name,
    gender: null,
    phone,
    phone2,
    phone3,
    extraPhones,
    email,
    whatsapp: phone,
    sortOrder: 0,
    emailOptOut: prior?.emailOptOut ?? false,
  }];
  return {
    household: {
      id,
      orgId: actor.orgId,
      name,
      street: input.street.trim(),
      city,
      state,
      zip: input.zip.trim(),
      country: input.country.trim() || "USA",
      lat,
      lng,
      extraAddresses: parseExtraAddresses(input.extraAddresses),
      notes: input.notes.trim(),
      projectId,
      sharedWithCora,
      ownerId,
      visitReaction: parseHouseholdReaction(input.visitReaction),
      possibleDuplicate: existing?.possibleDuplicate ?? false,
      duplicateOf: existing?.duplicateOf ?? null,
      scheduleCategoryId: blank(input.scheduleCategoryId),
      categoryIds: input.categoryIds.filter((categoryId) => db.categories.some((category) => category.id === categoryId && category.kind === "regular")),
      tags,
      customFields,
      createdBy: existing?.createdBy ?? actor.id,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    },
    people,
  };
}

function snapshotContact(db: Database, id: string): ContactSnapshot | null {
  const household = db.households.find((item) => item.id === id);
  if (!household) return null;
  return {
    household: { ...household, tags: [...household.tags], categoryIds: [...household.categoryIds], customFields: { ...household.customFields } },
    people: db.people.filter((person) => person.householdId === id).map((person) => ({ ...person })),
    contactVisits: (db.contactVisits ?? []).filter((visit) => visit.householdId === id).map((visit) => ({ ...visit })),
    visits: db.visits.filter((visit) => visit.householdId === id).map((visit) => ({ ...visit })),
  };
}

function visitsFromForm(actor: User, householdId: string, orgId: string, input: HouseholdInput["visits"], previous: ContactVisit[]): ContactVisit[] {
  return (input ?? []).filter((visit) => !visit.id?.startsWith("legacy-")).map((visit) => {
    const prior = visit.id ? previous.find((item) => item.id === visit.id) : undefined;
    const reaction = visit.reaction.trim() ? parseHouseholdReaction(visit.reaction) : null;
    if (visit.reaction.trim() && !reaction) throw new Error("Choose a reaction, or leave it blank.");
    const date = visit.visitDate.trim();
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Use a visit date like 2026-10-26, or leave it blank.");
    return {
      id: prior?.id ?? newId(),
      orgId,
      householdId,
      visited: visit.visited.trim(),
      visitedBy: (visit.visitedBy ?? prior?.visitedBy ?? "").trim() || null,
      reaction,
      notes: visit.notes.trim(),
      visitDate: date || null,
      status: visit.status?.trim() ? parseVisitStatus(visit.status).status : null,
      arrived: prior?.arrived ?? "",
      createdBy: prior?.createdBy ?? actor.id,
      createdAt: prior?.createdAt ?? new Date().toISOString(),
      importBatchId: prior?.importBatchId ?? null,
      activities: [...new Set((visit.activities ?? prior?.activities ?? []).map((item: string) => normalizeActivity(item)).filter(Boolean))],
    };
  });
}

async function syncContactVisits(previous: ContactVisit[], next: ContactVisit[]) {
  const nextIds = new Set(next.map((visit) => visit.id));
  for (const old of previous) {
    if (!nextIds.has(old.id)) await removeContactVisit(old.id);
  }
  for (const visit of next) {
    await writeContactVisit(visit, !previous.some((item) => item.id === visit.id));
  }
}

function tableMissing(message: string) {
  return /contact_visits|schema cache|could not find the table|does not exist/i.test(message);
}

export async function saveHousehold(actor: User, input: HouseholdInput): Promise<ActionResult<{ id: string }>> {
  try {
    assert(perms(actor).canEdit, "You don't have permission to edit households.");
    const db = await loadDatabase();
    const existing = input.id ? db.households.find((household) => household.id === input.id) : undefined;
    assert(!input.id || existing, "That household is no longer here.");
    const previous = existing ? snapshotContact(db, existing.id) : null;
    const { household, people } = householdFromInput(db, actor, input, existing);
    const nextVisits = visitsFromForm(actor, household.id, household.orgId, input.visits ?? [], previous?.contactVisits ?? []);
    const undo: UndoPayload = previous
      ? { type: "replace-contact", snapshot: previous }
      : { type: "delete-created", householdIds: [household.id] };
    if (isSupabaseMode()) {
      await writeHousehold(household, people, !existing);
      if (nextVisits.length || (previous?.contactVisits.length ?? 0)) {
        try {
          await syncContactVisits(previous?.contactVisits ?? [], nextVisits);
        } catch (error) {
          const message = error instanceof Error ? error.message : "";
          if (tableMissing(message)) {
            return { ok: true, data: { id: household.id }, warning: "Contact saved. Visit history is stored after migration 008 is applied.", undo };
          }
          throw error;
        }
      }
    } else {
      applyDemo((draft) => {
        const index = draft.households.findIndex((item) => item.id === household.id);
        if (index >= 0) draft.households[index] = household;
        else draft.households.push(household);
        draft.people = draft.people.filter((person) => person.householdId !== household.id).concat(people);
        const kept = new Set(nextVisits.map((visit) => visit.id));
        draft.contactVisits = (draft.contactVisits ?? []).filter((visit) => visit.householdId !== household.id || kept.has(visit.id));
        for (const visit of nextVisits) {
          const at = draft.contactVisits.findIndex((item) => item.id === visit.id);
          if (at >= 0) draft.contactVisits[at] = visit;
          else draft.contactVisits.push(visit);
        }
      });
    }
    return { ok: true, data: { id: household.id }, undo };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save the contact." };
  }
}

export async function deleteHouseholds(actor: User, ids: string[]): Promise<ActionResult> {
  try {
    assert(perms(actor).canDeleteContacts, "You don't have permission to delete contacts.");
    assert(ids.length, "Select a contact first.");
    const db = await loadDatabase();
    const snapshots = ids.map((id) => snapshotContact(db, id)).filter((item): item is ContactSnapshot => Boolean(item));
    if (isSupabaseMode()) {
      // Shliach soft-hide (visible to admins with a badge). Admin keeps the real deleted_at soft-delete.
      if (actor.role === "shliach") {
        await markShliachHidden(ids, true);
        return { ok: true, undo: { type: "restore-shliach-hidden", householdIds: ids } };
      }
      const mode = await markHouseholdsDeleted(ids, true);
      if (mode === "missing") {
        for (const id of ids) await removeHousehold(id);
        return { ok: true, undo: { type: "reinsert", snapshots } };
      }
      return { ok: true, undo: { type: "restore-deleted", householdIds: ids } };
    }
    applyDemo((draft) => {
      const drop = new Set(ids);
      draft.households = draft.households.filter((household) => !drop.has(household.id));
      draft.people = draft.people.filter((person) => !drop.has(person.householdId));
      draft.visits = draft.visits.filter((visit) => !drop.has(visit.householdId));
      draft.contactVisits = (draft.contactVisits ?? []).filter((visit) => !drop.has(visit.householdId));
      for (const route of draft.routes) {
        route.stops = route.stops.filter((stop) => !drop.has(stop.householdId)).map((stop, position) => ({ ...stop, position }));
      }
    });
    return { ok: true, undo: { type: "reinsert", snapshots } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not delete." };
  }
}


/** Defer for Chanukah (until = YYYY-MM-DD) or undo it (until = null). Changes nothing else on the contact. */
export async function setContactsDeferred(actor: User, ids: string[], until: string | null): Promise<ActionResult> {
  try {
    assert(perms(actor).canEdit, "You don't have permission to update contacts.");
    assert(ids.length, "Select a contact first.");
    assert(until === null || /^\d{4}-\d{2}-\d{2}$/.test(until), "Pick a valid date.");
    if (isSupabaseMode()) {
      const supabase = await (await import("@/lib/supabase/server")).createClient();
      const { data, error } = await supabase.from("households").update({ deferred_until: until }).in("id", ids).select("id");
      if (error) throw new Error(/deferred_until/.test(error.message) ? "Defer isn't set up yet. Try again in a minute." : error.message);
      assert((data ?? []).length, "You can't change this contact.");
    } else {
      applyDemo((draft) => {
        for (const row of draft.households) if (ids.includes(row.id)) row.deferredUntil = until;
      });
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not defer the contact." };
  }
}

export async function markContactsRemoved(
  actor: User,
  ids: string[],
  reason: "not_jewish" | "doesnt_exist",
): Promise<ActionResult> {
  try {
    assert(perms(actor).canEdit || perms(actor).canDeleteContacts, "You don't have permission to update contacts.");
    assert(ids.length, "Select a contact first.");
    const tag = reason === "not_jewish" ? "Not Jewish" : "Probably doesn't exist";
    const db = await loadDatabase();
    for (const id of ids) {
      const household = db.households.find((item) => item.id === id);
      if (!household) continue;
      const tags = [...new Set([...(household.tags ?? []), tag])];
      if (isSupabaseMode()) {
        const supabase = await (await import("@/lib/supabase/server")).createClient();
        const { error } = await supabase.from("households").update({ tags }).eq("id", id);
        if (error) throw new Error(error.message);
      } else {
        applyDemo((draft) => {
          const row = draft.households.find((item) => item.id === id);
          if (row) row.tags = tags;
        });
      }
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not tag the contact." };
  }
}

export async function setHouseholdSchedule(actor: User, householdId: string, scheduleCategoryId: string): Promise<ActionResult> {
  try {
    assert(perms(actor).canEdit, "You don't have permission to edit households.");
    const db = await loadDatabase();
    assert(db.households.some((household) => household.id === householdId), "That household is no longer here.");
    const next = blank(scheduleCategoryId);
    if (isSupabaseMode()) await patchHousehold(householdId, { schedule_category_id: next });
    else applyDemo((draft) => {
      const household = draft.households.find((item) => item.id === householdId);
      if (household) household.scheduleCategoryId = next;
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not update the schedule." };
  }
}

export async function setHouseholdCategories(actor: User, householdId: string, categoryIds: string[]): Promise<ActionResult> {
  try {
    assert(perms(actor).canEdit, "You don't have permission to edit households.");
    const db = await loadDatabase();
    const household = db.households.find((item) => item.id === householdId);
    assert(household, "That household is no longer here.");
    const next = categoryIds.filter((id) => db.categories.some((category) => category.id === id && category.kind === "regular"));
    if (isSupabaseMode()) await replaceCategories(householdId, next);
    else applyDemo((draft) => {
      const row = draft.households.find((item) => item.id === householdId);
      if (row) row.categoryIds = next;
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not update categories." };
  }
}

export async function importHouseholds(actor: User, rows: CsvHouseholdRow[]): Promise<ActionResult<{ created: number; updated: number; skipped: string[] }>> {
  try {
    assert(perms(actor).canImport, "You don't have permission to import contacts.");
    assert(rows.length <= 2000, "Import 2,000 rows or fewer at a time.");
    const db = await loadDatabase();
    let created = 0;
    let updated = 0;
    const skipped: string[] = [];
    const grouped = new Map<string, CsvHouseholdRow[]>();
    rows.forEach((row, index) => {
      const name = (row.personName || row.name).trim();
      if (!name) {
        skipped.push(`Row ${index + 2}: needs a name.`);
        return;
      }
      grouped.set(String(index), [{ ...row, name, personName: name }]);
    });

    for (const group of grouped.values()) {
      const first = group[0]!;
      const projectId = db.projects.find((project) => project.name.toLowerCase() === first.project.trim().toLowerCase())?.id ?? "";
      const scheduleId = db.categories.find((category) => category.kind === "scheduled" && category.name.toLowerCase() === first.schedule.trim().toLowerCase())?.id ?? "";
      const categoryIds: string[] = [];
      for (const label of first.categories.split(/[;|]/).map((part) => part.trim()).filter(Boolean)) {
        let category = db.categories.find((item) => item.kind === "regular" && item.name.toLowerCase() === label.toLowerCase());
        if (!category) {
          category = { id: newId(), orgId: actor.orgId, name: label, kind: "regular", intervalDays: null };
          db.categories.push(category);
          if (isSupabaseMode()) await writeCategory(category);
          else applyDemo((draft) => draft.categories.push(category!));
        }
        categoryIds.push(category.id);
      }
      const existing = db.households.find((household) => household.name.toLowerCase() === first.name.trim().toLowerCase() && household.zip === first.zip.trim());
      const people = group
        .filter((row) => row.personName.trim())
        .map((row) => ({
          id: "",
          name: row.personName,
          gender: row.gender,
          phone: row.phone,
          phone2: row.phone2 ?? "",
          phone3: row.phone3 ?? "",
          email: row.email,
          whatsapp: row.whatsapp,
        }));
      const result = await saveHousehold(actor, {
        id: existing?.id,
        name: first.name,
        street: first.street,
        city: first.city,
        state: first.state,
        zip: first.zip,
        country: first.country || "USA",
        lat: first.lat,
        lng: first.lng,
        notes: first.notes,
        projectId,
        scheduleCategoryId: scheduleId,
        categoryIds: categoryIds.length ? categoryIds : existing?.categoryIds ?? [],
        tags: first.tags,
        customFields: existing?.customFields ?? {},
        sharedWithCora: existing?.sharedWithCora ?? true,
        ownerId: existing?.ownerId ?? "",
        visitReaction: existing?.visitReaction ?? "",
        visits: [],
        people: people.length
          ? people
          : (existing ? db.people.filter((person) => person.householdId === existing.id).map((person) => ({
              id: person.id,
              name: person.name,
              gender: person.gender ?? "",
              phone: person.phone,
              phone2: person.phone2 ?? "",
              phone3: person.phone3 ?? "",
              extraPhones: person.extraPhones ?? [],
              email: person.email,
              whatsapp: person.whatsapp,
            })) : []),
      });
      if (!result.ok) {
        skipped.push(`${first.name}: ${result.error}`);
        continue;
      }
      if (existing) updated += 1;
      else {
        created += 1;
        db.households.push({ id: result.data!.id, name: first.name.trim(), zip: first.zip.trim() } as Household);
      }
    }
    return { ok: true, data: { created, updated, skipped } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Import failed." };
  }
}

export async function saveVisit(actor: User, input: VisitInput): Promise<ActionResult<{ id: string }>> {
  try {
    assert(perms(actor).canLogVisit, "You don't have permission to log visits.");
    const db = await loadDatabase();
    assert(input.householdId, "Choose a contact.");
    assert(canSeeHousehold(db, actor, input.householdId), "That household isn't on your routes.");
    // Offline mode: a new visit logged on the phone carries a client id that becomes the visit id.
    // If that visit is already saved (an earlier send got through), this is the same save again, not a second visit.
    const clientId = !input.id && input.clientId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.clientId) ? input.clientId.toLowerCase() : "";
    if (clientId) {
      const already = db.visits.find((visit) => visit.id === clientId) ?? (db.contactVisits ?? []).find((visit) => visit.id === clientId);
      if (already) {
        assert(already.householdId === input.householdId, "That visit belongs to a different contact.");
        return { ok: true, data: { id: clientId } };
      }
    }
    const date = input.visitDate.trim();
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Enter a visit date, or leave it blank.");
    const status = input.status ? parseStatus(input.status) : null;
    const reaction = visitLogReaction(input.reaction);
    const existing = input.id ? db.visits.find((visit) => visit.id === input.id) : undefined;
    const priorHistoryRow = input.id ? (db.contactVisits ?? []).find((item) => item.id === input.id) : undefined;
    const chosenName = (input.visited ?? "").trim();
    const namedProject = chosenName ? db.projects.find((item) => item.name.trim().toLowerCase() === chosenName.toLowerCase()) : undefined;
    if (input.id && !existing && !priorHistoryRow) throw new Error("That visit is no longer here. Close this and open it again.");
    if (input.id && !existing && priorHistoryRow) {
      // A visit saved on the contact's history (not the log-a-visit table): update that same row in place.
      assert(priorHistoryRow.householdId === input.householdId, "That visit belongs to a different contact.");
      const updated: ContactVisit = {
        ...priorHistoryRow,
        visited: chosenName || priorHistoryRow.visited,
        visitedBy: (input.visitedBy ?? "").trim() || priorHistoryRow.visitedBy
          || defaultVisitedBy(db.households.find((item) => item.id === input.householdId)?.state, chosenName || priorHistoryRow.visited) || null,
        reaction: parseHouseholdReaction(input.reaction),
        notes: input.details.trim(),
        visitDate: date || null,
        status: status ?? priorHistoryRow.status ?? "completed",
        activities: [...new Set((input.activities ?? priorHistoryRow.activities ?? []).map((item) => normalizeActivity(item)).filter(Boolean))],
        projectId: namedProject?.id ?? priorHistoryRow.projectId ?? null,
      };
      if (isSupabaseMode()) await writeContactVisit(updated, false);
      else applyDemo((draft) => {
        const list = draft.contactVisits ?? [];
        const index = list.findIndex((item) => item.id === updated.id);
        if (index >= 0) list[index] = updated;
        draft.contactVisits = list;
      });
      return { ok: true, data: { id: updated.id } };
    }
    if (existing && existing.visitorId && existing.visitorId !== actor.id && !perms(actor).canManage) {
      throw new Error("You can edit visits you logged. An admin can edit any visit.");
    }
    if (
      existing
      && actor.role === "bochur"
      && actor.projectId
      && existing.projectId
      && existing.projectId !== actor.projectId
    ) {
      throw new Error("You can only edit visits for your project.");
    }
    const visitProjectId =
      namedProject?.id
      ?? existing?.projectId
      ?? (actor.role === "bochur" ? actor.projectId ?? null : null)
      ?? null;
    const activities = [...new Set((input.activities ?? []).map((item) => normalizeActivity(item)).filter(Boolean))];
    const household = db.households.find((item) => item.id === input.householdId);
    const project = db.projects.find((item) => item.id === household?.projectId)?.name ?? "";
    const priorHistory = priorHistoryRow ?? (db.contactVisits ?? []).find((item) => item.id === (existing?.id ?? (clientId || "")));
    const chosenVisited = (input.visited ?? "").trim();
    const historyVisited = chosenVisited || priorHistory?.visited || project;
    // A state's season can name who went by default (Maine, Chanukah 5787). Anything typed in Who went wins.
    const seasonVisitors = defaultVisitedBy(household?.state, historyVisited);
    const typedVisitors = (input.visitedBy ?? "").trim();
    const visit: Visit = {
      id: existing?.id ?? (clientId || newId()),
      orgId: actor.orgId,
      householdId: input.householdId,
      visitorId: existing?.visitorId ?? actor.id,
      visitorName: existing?.visitorName ?? (seasonVisitors ? typedVisitors || seasonVisitors : actor.name),
      visitDate: date,
      status,
      reaction,
      details: input.details.trim(),
      followUpDate: existing?.followUpDate ?? null,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      projectId: visitProjectId,
      activities,
    };
    const history: ContactVisit = {
      id: visit.id,
      orgId: visit.orgId,
      householdId: visit.householdId,
      visited: historyVisited,
      visitedBy: typedVisitors || priorHistory?.visitedBy || seasonVisitors || null,
      reaction: parseHouseholdReaction(input.reaction),
      notes: visit.details,
      visitDate: date || null,
      status: status ?? "completed",
      arrived: priorHistory?.arrived ?? "",
      createdBy: priorHistory?.createdBy ?? actor.id,
      createdAt: priorHistory?.createdAt ?? visit.createdAt,
      importBatchId: priorHistory?.importBatchId ?? null,
      activities,
      projectId: namedProject?.id ?? priorHistory?.projectId ?? visit.projectId ?? household?.projectId ?? null,
    };
    const undo: UndoPayload = existing ? { type: "replace-visit", visit: existing } : { type: "delete-visit", id: visit.id };
    if (isSupabaseMode()) {
      try {
        await writeVisit(visit, !existing);
      } catch (error) {
        // Two sends of the same offline visit raced: the other one saved it.
        if (clientId && /duplicate key|23505|already exists/i.test(error instanceof Error ? error.message : "")) return { ok: true, data: { id: visit.id } };
        throw error;
      }
      try {
        await writeContactVisit(history, !priorHistory);
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (!permissionDenied(message)) throw error;
        return {
          ok: true,
          data: { id: visit.id },
          undo,
          warning: "Visit logged. Apply migration 012 so the season is stored on the visit history row.",
        };
      }
    } else applyDemo((draft) => {
      const index = draft.visits.findIndex((item) => item.id === visit.id);
      if (index >= 0) draft.visits[index] = visit;
      else draft.visits.push(visit);
      const historyIndex = (draft.contactVisits ?? []).findIndex((item) => item.id === history.id);
      draft.contactVisits = draft.contactVisits ?? [];
      if (historyIndex >= 0) draft.contactVisits[historyIndex] = history;
      else draft.contactVisits.push(history);
    });
    return { ok: true, data: { id: visit.id }, undo };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save the visit." };
  }
}

export async function deleteVisit(actor: User, id: string): Promise<ActionResult> {
  try {
    assert(perms(actor).canManage, "Only an admin can delete a visit.");
    const db = await loadDatabase();
    const existing = db.visits.find((visit) => visit.id === id);
    if (isSupabaseMode()) {
      const mode = await softDeleteVisits([id], true);
      await removeContactVisit(id);
      if (mode === "missing") {
        await removeVisit(id);
        return existing ? { ok: true, undo: { type: "restore-visit", visit: existing, mode: "reinsert" } } : { ok: true };
      }
      return existing ? { ok: true, undo: { type: "restore-visit", visit: existing, mode: "undelete" } } : { ok: true };
    }
    applyDemo((draft) => {
      draft.visits = draft.visits.filter((visit) => visit.id !== id);
    });
    return existing ? { ok: true, undo: { type: "restore-visit", visit: existing, mode: "reinsert" } } : { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not delete the visit." };
  }
}

export async function removeContactVisitFromContact(actor: User, id: string): Promise<ActionResult> {
  try {
    const allowed = perms(actor);
    assert(allowed.canEdit || allowed.canLogVisit, "You don't have permission to remove a visit.");
    const db = await loadDatabase();

    if (id.startsWith("legacy-")) {
      const householdId = id.slice("legacy-".length);
      const household = db.households.find((item) => item.id === householdId);
      assert(household, "That visit is already gone.");
      assert(allowed.canDeleteContacts && canEditContact(actor, household.ownerId, db.users, todayIso()), "You can't remove this visit.");
      const undo: UndoPayload = {
        type: "restore-legacy-visit",
        householdId,
        projectId: household.projectId,
        visitReaction: household.visitReaction,
        notes: household.notes,
      };
      if (isSupabaseMode()) {
        await setLegacyVisitFields(householdId, { project_id: null, visit_reaction: null, notes: "" });
      } else {
        applyDemo((draft) => {
          const row = draft.households.find((item) => item.id === householdId);
          if (row) {
            row.projectId = null;
            row.visitReaction = null;
            row.notes = "";
          }
        });
      }
      return { ok: true, undo };
    }

    const removed = new Set(db.removedVisitIds ?? []);
    const history = (db.contactVisits ?? []).find((item) => item.id === id && !removed.has(item.id));
    const log = db.visits.find((item) => item.id === id && !removed.has(item.id));
    assert(history || log, "That visit is already gone.");
    const householdId = history?.householdId ?? log?.householdId ?? "";
    const household = db.households.find((item) => item.id === householdId);
    const creator = history?.createdBy ?? log?.visitorId ?? null;
    const visitProject = history?.projectId ?? log?.projectId ?? household?.projectId ?? null;
    const ownProjectOk =
      actor.role !== "bochur"
      || Boolean(actor.projectId && visitProject && visitProject === actor.projectId);
    assert(
      (allowed.canDeleteContacts && canEditContact(actor, household?.ownerId ?? null, db.users, todayIso()))
        || (allowed.canLogVisit && creator === actor.id && ownProjectOk),
      "You can't remove this visit.",
    );
    if (isSupabaseMode()) {
      if (log) await setVisitLogRemoved(id, true);
      if (history) {
        try {
          await setContactVisitRemoved(id, true);
        } catch (error) {
          if (log) await setVisitLogRemoved(id, false).catch(() => undefined);
          throw error;
        }
      }
    } else {
      applyDemo((draft) => {
        draft.removedVisitIds = [...new Set([...(draft.removedVisitIds ?? []), id])];
      });
    }
    return { ok: true, undo: { type: "restore-contact-visit", id, history: Boolean(history), log: Boolean(log) } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not remove the visit." };
  }
}

export async function saveRoute(actor: User, input: RouteInput, opts: { hideSummer?: boolean } = {}): Promise<ActionResult<{ id: string }>> {
  try {
    assert(perms(actor).canCreateRoute, "You don't have permission to build routes.");
    assert(input.name.trim(), "Name the route.");
    assert(input.householdIds.length, "Add at least one stop.");
    const db = await loadDatabase();
    const existing = input.id ? db.routes.find((route) => route.id === input.id) : undefined;
    // Editing a route that was deleted (or hidden) meanwhile must fail, not quietly make a new one.
    assert(!input.id || existing, "That route is no longer available. It may have been deleted.");
    // A contact who is deleted or tagged (deceased, not Jewish, probably doesn't exist) is never put on a route.
    const visible = input.householdIds.filter((id) => {
      const household = db.households.find((item) => item.id === id);
      if (!household || !canSeeHousehold(db, actor, id)) return false;
      const reason = hiddenReason({ ...household, deferredUntil: null }, {});
      return !reason;
    });
    // Editing or re-ordering a route must not drop hidden stops: contacts deferred for Chanukah, tagged,
    // deleted, or summer homes while the Summer homes button hides them. The list the person edits never
    // shows them, so they are left in the database untouched and keep their place for when they come back.
    const plan = existing ? planRouteSave(visible, existing.stops, db.households, { hideSummer: opts.hideSummer }) : { ids: visible, held: [] as string[] };
    const heldIds = new Set(plan.held);
    assert(visible.length || plan.held.length, "Those households aren't available to you.");
    const route = {
      id: existing?.id ?? newId(),
      orgId: actor.orgId,
      name: input.name.trim(),
      projectId: blank(input.projectId),
      optimized: input.optimized,
      createdBy: existing?.createdBy ?? actor.id,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      stops: plan.ids.map((householdId, position) => ({ householdId, position })),
    };
    if (isSupabaseMode()) {
      // Only the stops this person can see are replaced; hidden stops (and stops on contacts hidden from them) stay put untouched.
      const mine = existing?.stops
        .map((stop) => stop.householdId)
        .filter((id) => canSeeHousehold(db, actor, id) && !heldIds.has(id));
      await writeRoute({ ...route, stops: route.stops.filter((stop) => !heldIds.has(stop.householdId)) }, !existing, mine);
    } else applyDemo((draft) => {
      const index = draft.routes.findIndex((item) => item.id === route.id);
      if (index >= 0) draft.routes[index] = route;
      else draft.routes.push(route);
    });
    return { ok: true, data: { id: route.id } };
  } catch (error) {
    return { ok: false, error: routeSaveError(error) };
  }
}

function routeSaveError(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (/row-level security|permission denied/i.test(message)) {
    return "The route wasn't saved: your account isn't allowed to save routes right now. Ask a Cora Connect admin to check your access.";
  }
  if (/fetch failed|network|timeout/i.test(message)) return "The route wasn't saved: the connection dropped. Try again.";
  return message ? `The route wasn't saved. ${message.replace(/^(Save route|Save stops|Check route): /, "")}` : "The route wasn't saved. Try again.";
}

export async function deleteRoute(actor: User, id: string): Promise<ActionResult> {
  try {
    assert(perms(actor).canDeleteRoute, "Only an admin can delete a route.");
    if (isSupabaseMode()) await removeRoute(id);
    else applyDemo((draft) => {
      draft.routes = draft.routes.filter((route) => route.id !== id);
      for (const user of draft.users) user.assignedRouteIds = user.assignedRouteIds.filter((routeId) => routeId !== id);
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not delete the route." };
  }
}

/** Delete the routes picked one by one. There is no "delete all"; each id is named. */
export async function deleteRoutes(actor: User, ids: string[]): Promise<ActionResult> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return { ok: false, error: "Pick the routes to delete." };
  if (unique.length > 200) return { ok: false, error: "Pick fewer routes at a time." };
  for (const id of unique) {
    const result = await deleteRoute(actor, id);
    if (!result.ok) return result;
  }
  return { ok: true };
}

export async function saveMember(actor: User, input: MemberInput): Promise<ActionResult> {
  try {
    assert(perms(actor).canManage, "Only an admin can change the team.");
    const name = input.name.trim();
    const email = input.email.trim().toLowerCase();
    assert(name, "Enter a name.");
    assert(/.+@.+\..+/.test(email), "Enter a valid email.");
    const db = await loadDatabase();
    const expiresAt = blank(input.expiresAt);
    const assigned = input.assignedRouteIds.filter((id) => db.routes.some((route) => route.id === id));
    const existingUser = input.id ? db.users.find((user) => user.id === input.id) : undefined;
    const existingInvite = input.id ? db.invites.find((invite) => invite.id === input.id) : undefined;
    const emailTaken = db.users.some((user) => user.email.toLowerCase() === email && user.id !== existingUser?.id)
      || db.invites.some((invite) => invite.email.toLowerCase() === email && !invite.acceptedAt && invite.id !== existingInvite?.id);
    assert(!emailTaken, "That email is already on the team.");
    if (existingUser?.role === "admin" && input.role !== "admin") {
      const admins = db.users.filter((user) => user.role === "admin");
      assert(admins.length > 1, "Keep at least one admin on the account.");
    }
    const split = (value: string | undefined) => [...new Set((value ?? "").split(/[,\n]/).map((part) => part.trim()).filter(Boolean))];
    const territory = input.role === "shliach"
      ? territoryRows(split(input.territoryStates), split(input.territoryAreas))
      : [];
    const fullAccess = input.role === "admin" || input.role === "shliach";
    const isBochur = input.role === "bochur";
    let bochurLeaderId: string | null = null;
    if (isBochur) {
      assert(!existingUser || existingUser.role === "bochur", "To make an existing account a bochur, approve it as a bochur and pick his shliach.");
      const leader = db.users.find((user) => user.id === input.leaderId);
      assert(leader && leader.role === "shliach", "Pick the shliach for this bochur.");
      bochurLeaderId = leader.id;
    }
    // A bochur sees history and contacts but cannot edit; he stays pending until his shliach approves him in My Team.
    const canViewHistory = fullAccess || isBochur ? true : input.canViewHistory;
    const canViewContact = fullAccess || isBochur ? true : input.canViewContact;
    const canEdit = fullAccess ? true : isBochur ? false : input.canEdit;

    if (existingUser) {
      const emailChanged = existingUser.email.toLowerCase() !== email;
      const pendingLogin = existingUser.hasSignedIn === false || existingUser.status === "invited";
      if (emailChanged && !pendingLogin) {
        throw new Error("That person has already signed in. The login email was not changed.");
      }
      const next: User = {
        ...existingUser,
        name,
        email: emailChanged && pendingLogin ? email : existingUser.email,
        role: input.role,
        expiresAt,
        canViewHistory,
        canViewContact,
        canEdit,
        assignedRouteIds: assigned,
        territory: input.role === "shliach" ? territory : input.role === "admin" ? [] : existingUser.territory,
      };
      if (isSupabaseMode()) {
        await writeProfile(next, { email: emailChanged && pendingLogin });
        if (emailChanged && pendingLogin) await updatePendingLoginEmail(next.id, email);
        if (input.role === "shliach" || input.role === "admin") await replaceTerritories(next.id, territory);
      } else applyDemo((draft) => {
        const index = draft.users.findIndex((user) => user.id === next.id);
        if (index >= 0) draft.users[index] = next;
      });
      if (emailChanged && pendingLogin) {
        return deliverInvite({ email, profileId: next.id, resent: true });
      }
      return { ok: true };
    }

    if (existingInvite || (!existingUser && isSupabaseMode())) {
      const invite = {
        id: existingInvite?.id ?? newId(),
        orgId: actor.orgId,
        name,
        email,
        role: input.role,
        expiresAt,
        canViewHistory,
        canViewContact,
        canEdit,
        assignedRouteIds: assigned,
        territory,
        leaderId: bochurLeaderId,
        acceptedAt: null,
        createdAt: existingInvite?.createdAt ?? new Date().toISOString(),
      };
      if (isSupabaseMode()) await writeInvite(invite);
      else applyDemo((draft) => {
        const index = draft.invites.findIndex((item) => item.id === invite.id);
        if (index >= 0) draft.invites[index] = invite;
        else draft.invites.push(invite);
      });
      const isNew = !existingInvite;
      const emailChanged = Boolean(existingInvite && existingInvite.email.toLowerCase() !== email);
      if (isNew || emailChanged) {
        return deliverInvite({ email, inviteId: invite.id, resent: emailChanged });
      }
      return { ok: true };
    }

    const user: User = {
      id: newId(),
      orgId: actor.orgId,
      name,
      email,
      passwordHash: hashPassword(DEMO_PASSWORD),
      role: input.role,
      status: "invited",
      expiresAt,
      canViewHistory,
      canViewContact,
      canEdit,
      assignedRouteIds: assigned,
      leaderId: bochurLeaderId,
      territory,
    };
    applyDemo((draft) => draft.users.push(user));
    return { ok: true, warning: `Invite saved. In this preview they can sign in with the demo password (${DEMO_PASSWORD}).` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save the team member." };
  }
}

export async function deleteMember(actor: User, id: string, kind: "member" | "invite"): Promise<ActionResult> {
  try {
    assert(perms(actor).canManage, "Only an admin can change the team.");
    assert(id !== actor.id, "You can't remove your own login.");
    const db = await loadDatabase();
    if (kind === "member") {
      const target = db.users.find((user) => user.id === id);
      if (target?.role === "admin" && db.users.filter((user) => user.role === "admin").length <= 1) {
        throw new Error("Keep at least one admin on the account.");
      }
      if (isSupabaseMode()) await removeProfile(id);
      else applyDemo((draft) => {
        draft.users = draft.users.filter((user) => user.id !== id);
      });
    } else if (isSupabaseMode()) await removeInvite(id);
    else applyDemo((draft) => {
      draft.invites = draft.invites.filter((invite) => invite.id !== id);
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not remove that person." };
  }
}

async function deliverInvite(opts: { email: string; inviteId?: string; profileId?: string; resent?: boolean }): Promise<ActionResult> {
  const email = opts.email.trim().toLowerCase();
  if (isSupabaseMode()) {
    if (opts.inviteId || !opts.profileId) await stampInviteSent({ email, inviteId: opts.inviteId });
    if (opts.profileId) await stampProfileInvited(opts.profileId);
    const sent = await sendInviteEmail(email);
    if (!sent.ok) {
      return {
        ok: true,
        warning: opts.resent
          ? `The email was updated, but the invite could not be sent to ${email}: ${sent.error}`
          : `The invite was saved, but the email could not be sent to ${email}: ${sent.error}`,
      };
    }
  }
  return { ok: true, warning: opts.resent ? `Invite resent to ${email}` : `Invite sent to ${email}` };
}

export async function resendMemberInvite(actor: User, id: string, kind: "member" | "invite"): Promise<ActionResult> {
  try {
    assert(perms(actor).canManage, "Only an admin can resend an invite.");
    const db = await loadDatabase();
    if (kind === "invite") {
      const invite = db.invites.find((item) => item.id === id && !item.acceptedAt);
      assert(invite, "That invite is no longer open.");
      return deliverInvite({ email: invite.email, inviteId: invite.id, resent: true });
    }
    const target = db.users.find((user) => user.id === id);
    assert(target, "That account is not on this team.");
    const pendingLogin = target.hasSignedIn === false || target.status === "invited";
    assert(pendingLogin, "That person has already signed in.");
    return deliverInvite({ email: target.email, profileId: target.id, resent: true });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not resend the invite." };
  }
}

function territoryRows(states: string[], areas: string[]) {
  const cleanStates = [...new Set(states.map((state) => normalizeState(state)).filter(Boolean))];
  const cleanAreas = [...new Set(areas.map((area) => area.trim()).filter(Boolean))];
  assert(cleanStates.length, "Assign at least one state for this shliach.");
  if (!cleanAreas.length) return cleanStates.map((state) => ({ state, area: "" }));
  return cleanStates.flatMap((state) => cleanAreas.map((area) => ({ state, area })));
}

export async function setAccountApproval(
  actor: User,
  id: string,
  decision: ApprovalDecision,
  territory?: { states: string[]; areas: string[] },
  leaderId?: string,
): Promise<ActionResult> {
  try {
    assert(perms(actor).canManage, "Only an approved admin can approve accounts.");
    assert(id !== actor.id, "You can't change your own approval.");
    const db = await loadDatabase();
    const target = db.users.find((user) => user.id === id);
    assert(target, "That account is not on this team.");
    assert(target.email.toLowerCase() !== OWNER_EMAIL, "That login stays a Cora Connect admin.");
    const rows = decision === "shliach" ? territoryRows(territory?.states ?? [], territory?.areas ?? []) : [];
    if (decision === "bochur") {
      const leader = db.users.find((user) => user.id === leaderId);
      assert(leader && leader.role === "shliach", "Pick the shliach for this bochur.");
      // The database keeps him pending until that shliach approves him in My Team.
      if (isSupabaseMode()) await setBochurAdminApproval(id, leader.id);
      else applyDemo((draft) => {
        const index = draft.users.findIndex((user) => user.id === id);
        if (index >= 0) draft.users[index] = { ...draft.users[index]!, role: "bochur", status: "pending", leaderId: leader.id, adminApprovedAt: new Date().toISOString() };
      });
      return { ok: true };
    }
    const patch =
      decision === "admin"
        ? { role: "admin" as const, status: "approved" as const, canViewHistory: true, canViewContact: true, canEdit: true }
        : decision === "shliach"
          ? { role: "shliach" as const, status: "approved" as const, canViewHistory: true, canViewContact: true, canEdit: true }
          : decision === "reject"
            ? { role: "visitor" as const, status: "rejected" as const, canViewHistory: false, canViewContact: false, canEdit: false }
            : { role: target.role, status: "disabled" as const, canViewHistory: false, canViewContact: false, canEdit: false };
    if (isSupabaseMode()) {
      await setProfileAccess(id, patch);
      if (decision === "shliach" || decision === "reject") await replaceTerritories(id, rows);
    } else applyDemo((draft) => {
      const index = draft.users.findIndex((user) => user.id === id);
      if (index >= 0) {
        draft.users[index] = {
          ...draft.users[index]!,
          ...patch,
          territory: decision === "shliach" ? rows : decision === "reject" ? [] : draft.users[index]!.territory,
        };
      }
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not update that account." };
  }
}

export async function importContacts(
  actor: User,
  plan: ContactImport,
): Promise<ActionResult<{ rowsRead: number; created: number; visitsMerged: number; possible: number; errors: string[]; warnings: string[] }>> {
  try {
    assert(perms(actor).canImport, "You don't have permission to import contacts.");
    assert(plan.rows.length > 0, "Nothing to import.");
    assert(plan.rows.length <= 2000, "Import 2,000 rows or fewer at a time.");
    const db = await loadDatabase();
    const self = db.users.find((user) => user.id === actor.id) ?? actor;
    const territory = self.role === "shliach" ? (self.territory ?? []) : [];
    const fallback = plan.visitedFallback
      ? db.projects.find((item) => item.id === plan.visitedFallback)?.name || plan.visitedFallback
      : "";
    const prepared = planImport(plan.rows, db.households.filter((household) => !household.deletedAt).map((household) => {
      const people = db.people.filter((item) => item.householdId === household.id);
      const person = people[0];
      const visits = (db.contactVisits ?? []).filter((visit) => visit.householdId === household.id).map((visit) => visit.visited);
      const project = db.projects.find((item) => item.id === household.projectId)?.name ?? "";
      return {
        id: household.id,
        name: person?.name || household.name,
        phone: person?.phone ?? "",
        phone2: person?.phone2 ?? "",
        phone3: person?.phone3 ?? "",
        email: person?.email ?? "",
        street: household.street,
        city: household.city,
        state: household.state,
        people: people.map((item) => ({ name: item.name, phone: item.phone, phone2: item.phone2, phone3: item.phone3, email: item.email })),
        visited: visits.length ? visits : project ? [project] : [],
      };
    }), { territory, fallbackVisited: fallback, notDuplicatePairs: db.notDuplicatePairs });
    assert(prepared.rowsRead > 0, "Nothing to import.");
    const batchId = newId();
    const householdIds: string[] = [];
    const visitIds: string[] = [];
    const known = new Set(db.households.map((household) => household.id));
    let created = 0;
    let visitsMerged = 0;
    let failed = 0;
    const errors: string[] = [];
    const warnings = [...prepared.warnings];
    let flagsStored = true;
    const savedIds = new Set<string>();

    for (const contact of prepared.contacts) {
      if (!contact.existingId) continue;
      try {
        for (const visit of contact.visits) {
          const row: ContactVisit = {
            id: newId(),
            orgId: actor.orgId,
            householdId: contact.existingId,
            visited: visit.visited,
            reaction: visit.reaction,
            notes: visit.notes,
            visitDate: visit.visitDate || null,
            status: visit.status,
            arrived: "",
            createdBy: actor.id,
            createdAt: new Date().toISOString(),
            activities: [],
      importBatchId: batchId,
          };
          if (isSupabaseMode()) await writeContactVisit(row, true);
          else applyDemo((draft) => { draft.contactVisits = [...(draft.contactVisits ?? []), row]; });
          visitIds.push(row.id);
        }
        visitsMerged += contact.fromRows;
      } catch (error) {
        failed += contact.fromRows;
        errors.push(`${contact.name}: ${error instanceof Error ? error.message : "Could not add the visit."}`);
      }
    }

    const writes = importWrites(prepared.contacts, known);
    for (const write of writes) {
      const contact = write.contact;
      const input: HouseholdInput = {
        id: write.id,
        name: contact.name,
        street: contact.street,
        city: contact.city,
        state: contact.state,
        zip: contact.zip,
        country: "USA",
        lat: "",
        lng: "",
        notes: "",
        projectId: "",
        scheduleCategoryId: "",
        categoryIds: [],
        tags: contact.tags.join(", "),
        customFields: {},
        sharedWithCora: self.role === "admin" ? true : (contact.shareWithCora ?? plan.sharedWithCora),
        ownerId: "",
        visitReaction: "",
        visits: contact.visits.map((visit) => ({
          visited: visit.visited,
          status: visit.status,
          reaction: visit.reaction ?? "",
          notes: visit.notes,
          visitDate: visit.visitDate,
        })),
        people: [{ name: contact.name, gender: "", phone: contact.phone, phone2: contact.phone2 ?? "", phone3: contact.phone3 ?? "", email: contact.email, whatsapp: "" }],
      };
      try {
        const { household, people } = householdFromInput(db, actor, input, undefined);
        household.id = write.id;
        people.forEach((person) => { person.householdId = write.id; });
        household.possibleDuplicate = contact.possibleDuplicate;
        household.duplicateOf = write.duplicateOf;
        const nextVisits = visitsFromForm(actor, household.id, household.orgId, input.visits, []).map((visit) => ({ ...visit, importBatchId: batchId }));
        if (isSupabaseMode()) {
          await writeHousehold(household, people, true, {
            importBatchId: batchId,
            possibleDuplicate: contact.possibleDuplicate,
            duplicateOf: write.duplicateOf,
          });
          if (nextVisits.length) await syncContactVisits([], nextVisits);
        } else {
          applyDemo((draft) => {
            draft.households.push(household);
            draft.people.push(...people);
            draft.contactVisits = [...(draft.contactVisits ?? []), ...nextVisits];
          });
        }
        savedIds.add(write.id);
        known.add(write.id);
        householdIds.push(household.id);
        visitIds.push(...nextVisits.map((visit) => visit.id));
        created += 1;
        visitsMerged += Math.max(0, contact.fromRows - 1);
        db.households.push(household);
      } catch (error) {
        failed += contact.fromRows;
        errors.push(`${contact.name}: ${error instanceof Error ? error.message : "Could not save the contact."}`);
      }
    }

    for (const write of writes) {
      const target = write.contact.duplicateOfId;
      if (!write.contact.possibleDuplicate || !target || write.duplicateOf || !savedIds.has(write.id) || !known.has(target)) continue;
      try {
        if (isSupabaseMode()) {
          const stored = await patchHouseholdFlags(write.id, { possible_duplicate: true, duplicate_of: target });
          if (!stored) flagsStored = false;
        } else {
          applyDemo((draft) => {
            const household = draft.households.find((item) => item.id === write.id);
            if (household) household.duplicateOf = target;
          });
        }
      } catch (error) {
        warnings.push(`${write.contact.name}: saved, but the duplicate link could not be stored. ${error instanceof Error ? error.message : ""}`.trim());
      }
    }
    if (!flagsStored) warnings.push("Possible-duplicate flags need migration 008 before they can be stored.");
    return {
      ok: true,
      data: { rowsRead: prepared.rowsRead, created, visitsMerged, possible: prepared.possible, errors, warnings },
      undo: { type: "import", batchId, householdIds, visitIds },
      warning: failed ? `${failed} row${failed === 1 ? "" : "s"} could not be saved.` : undefined,
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Import failed." };
  }
}

async function restoreContact(snapshot: ContactSnapshot, create: boolean) {
  if (isSupabaseMode()) {
    if (!create) await markHouseholdsDeleted([snapshot.household.id], false);
    await writeHousehold(snapshot.household, snapshot.people, create);
    const db = await loadDatabase();
    const currentVisits = (db.contactVisits ?? []).filter((visit) => visit.householdId === snapshot.household.id);
    try {
      await syncContactVisits(currentVisits, snapshot.contactVisits);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (!tableMissing(message)) throw error;
    }
    const currentLogs = db.visits.filter((visit) => visit.householdId === snapshot.household.id);
    const nextIds = new Set(snapshot.visits.map((visit) => visit.id));
    for (const old of currentLogs) {
      if (!nextIds.has(old.id)) await removeVisit(old.id);
    }
    for (const visit of snapshot.visits) {
      await writeVisit(visit, !currentLogs.some((item) => item.id === visit.id));
    }
    return;
  }
  applyDemo((draft) => {
    const index = draft.households.findIndex((item) => item.id === snapshot.household.id);
    if (index >= 0) draft.households[index] = snapshot.household;
    else draft.households.push(snapshot.household);
    draft.people = draft.people.filter((person) => person.householdId !== snapshot.household.id).concat(snapshot.people);
    const kept = new Set(snapshot.contactVisits.map((visit) => visit.id));
    draft.contactVisits = (draft.contactVisits ?? []).filter((visit) => visit.householdId !== snapshot.household.id || kept.has(visit.id));
    for (const visit of snapshot.contactVisits) {
      const at = draft.contactVisits.findIndex((item) => item.id === visit.id);
      if (at >= 0) draft.contactVisits[at] = visit;
      else draft.contactVisits.push(visit);
    }
    const logKept = new Set(snapshot.visits.map((visit) => visit.id));
    draft.visits = draft.visits.filter((visit) => visit.householdId !== snapshot.household.id || logKept.has(visit.id));
    for (const visit of snapshot.visits) {
      const at = draft.visits.findIndex((item) => item.id === visit.id);
      if (at >= 0) draft.visits[at] = visit;
      else draft.visits.push(visit);
    }
  });
}

async function moveVisitsBack(snapshot: ContactSnapshot) {
  if (isSupabaseMode()) {
    try {
      for (const visit of snapshot.contactVisits) await writeContactVisit(visit, false);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (!tableMissing(message)) throw error;
    }
    for (const visit of snapshot.visits) await writeVisit(visit, false);
    return;
  }
  applyDemo((draft) => {
    for (const visit of snapshot.contactVisits) {
      const at = (draft.contactVisits ?? []).findIndex((item) => item.id === visit.id);
      if (at >= 0) draft.contactVisits[at] = visit;
    }
    for (const visit of snapshot.visits) {
      const at = draft.visits.findIndex((item) => item.id === visit.id);
      if (at >= 0) draft.visits[at] = visit;
    }
  });
}

function historyFromLog(visit: Visit): ContactVisit {
  return {
    id: visit.id,
    orgId: visit.orgId,
    householdId: visit.householdId,
    visited: "",
    reaction: parseHouseholdReaction(visit.reaction ?? ""),
    notes: visit.details,
    visitDate: visit.visitDate || null,
    status: visit.status ?? "completed",
    arrived: "",
    createdBy: visit.visitorId,
    createdAt: visit.createdAt,
    activities: [],
    importBatchId: null,
  };
}

export async function applyUndo(actor: User, undo: UndoPayload): Promise<ActionResult> {
  try {
    assert(perms(actor).canEdit || perms(actor).canLogVisit, "You don't have permission to undo that.");
    if (isSupabaseMode()) {
      if (undo.type === "delete-created") {
        for (const id of undo.householdIds) await removeHousehold(id);
      } else if (undo.type === "restore-deleted") {
        await markHouseholdsDeleted(undo.householdIds, false);
      } else if (undo.type === "reinsert") {
        for (const snapshot of undo.snapshots) await restoreContact(snapshot, true);
      } else if (undo.type === "replace-contact") {
        await restoreContact(undo.snapshot, false);
      } else if (undo.type === "restore-visit") {
        if (undo.mode === "undelete") {
          const mode = await softDeleteVisits([undo.visit.id], false);
          if (mode === "missing") await writeVisit(undo.visit, true);
        } else await writeVisit(undo.visit, true);
        await writeContactVisit(historyFromLog(undo.visit), true);
      } else if (undo.type === "replace-visit") {
        await writeVisit(undo.visit, false);
        await writeContactVisit(historyFromLog(undo.visit), false);
      } else if (undo.type === "delete-visit") {
        await removeVisit(undo.id);
        await removeContactVisit(undo.id);
      } else if (undo.type === "restore-contact-visit") {
        if (undo.log) await setVisitLogRemoved(undo.id, false);
        if (undo.history ?? true) await setContactVisitRemoved(undo.id, false);
      } else if (undo.type === "restore-legacy-visit") {
        await setLegacyVisitFields(undo.householdId, {
          project_id: undo.projectId,
          visit_reaction: undo.visitReaction,
          notes: undo.notes,
        });
      } else if (undo.type === "import") {
        await undoImportRows(undo.batchId, undo.householdIds, undo.visitIds);
      } else if (undo.type === "flags") {
        if (undo.pair) await setNotDuplicatePair("", undo.pair[0], undo.pair[1], false);
        await patchHouseholdFlags(undo.id, { possible_duplicate: undo.possibleDuplicate, duplicate_of: undo.duplicateOf });
      } else if (undo.type === "merge") {
        const exists = await householdExists(undo.source.household.id);
        if (exists) await markHouseholdsDeleted([undo.source.household.id], false);
        await writeHousehold(undo.source.household, undo.source.people, !exists);
        await moveVisitsBack(undo.source);
        await writeHousehold(undo.target.household, undo.target.people, false);
        await moveVisitsBack(undo.target);
      }
    } else {
      applyDemo((draft) => {
        if (undo.type === "delete-created" || undo.type === "import") {
          const homes = new Set(undo.type === "import" ? undo.householdIds : undo.householdIds);
          const visits = new Set(undo.type === "import" ? undo.visitIds : []);
          draft.households = draft.households.filter((household) => !homes.has(household.id));
          draft.people = draft.people.filter((person) => !homes.has(person.householdId));
          draft.visits = draft.visits.filter((visit) => !homes.has(visit.householdId));
          draft.contactVisits = (draft.contactVisits ?? []).filter((visit) => !homes.has(visit.householdId) && !visits.has(visit.id));
        }
      });
      if (undo.type === "restore-deleted" || undo.type === "reinsert") {
        const snapshots = undo.type === "reinsert" ? undo.snapshots : [];
        for (const snapshot of snapshots) await restoreContact(snapshot, true);
      } else if (undo.type === "replace-contact") await restoreContact(undo.snapshot, false);
      else if (undo.type === "restore-visit" || undo.type === "replace-visit") {
        applyDemo((draft) => {
          const visit = undo.type === "restore-visit" ? undo.visit : undo.visit;
          const index = draft.visits.findIndex((item) => item.id === visit.id);
          if (index >= 0) draft.visits[index] = visit;
          else draft.visits.push(visit);
        });
      } else if (undo.type === "delete-visit") {
        applyDemo((draft) => {
          draft.visits = draft.visits.filter((visit) => visit.id !== undo.id);
          draft.contactVisits = (draft.contactVisits ?? []).filter((visit) => visit.id !== undo.id);
        });
      } else if (undo.type === "restore-contact-visit") {
        applyDemo((draft) => {
          draft.removedVisitIds = (draft.removedVisitIds ?? []).filter((item) => item !== undo.id);
        });
      } else if (undo.type === "restore-legacy-visit") {
        applyDemo((draft) => {
          const row = draft.households.find((item) => item.id === undo.householdId);
          if (row) {
            row.projectId = undo.projectId;
            row.visitReaction = undo.visitReaction;
            row.notes = undo.notes;
          }
        });
      } else if (undo.type === "flags") {
        applyDemo((draft) => {
          const household = draft.households.find((item) => item.id === undo.id);
          if (household) {
            household.possibleDuplicate = undo.possibleDuplicate;
            household.duplicateOf = undo.duplicateOf;
          }
        });
      } else if (undo.type === "merge") {
        await restoreContact(undo.source, true);
        await moveVisitsBack(undo.source);
        await restoreContact(undo.target, false);
        await moveVisitsBack(undo.target);
      }
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not undo that." };
  }
}

export async function dismissDuplicate(actor: User, id: string, otherId?: string | null): Promise<ActionResult> {
  try {
    assert(perms(actor).canEdit, "You don't have permission to edit contacts.");
    const db = await loadDatabase();
    const household = db.households.find((item) => item.id === id);
    assert(household, "That contact is no longer here.");
    const self = db.users.find((user) => user.id === actor.id) ?? actor;
    assert(
      canMarkNotDuplicate(self, household.ownerId, db.users, todayIso(), household.sharedWithCora, household.state, household.city),
      self.role === "shliach" ? "You can only do this on your own contacts." : "You don't have permission to change this contact.",
    );
    const other = otherId || household.duplicateOf;
    const pair: [string, string] | undefined = other && other !== id && db.households.some((item) => item.id === other) ? [id, other] : undefined;
    const previous = { possibleDuplicate: household.possibleDuplicate, duplicateOf: household.duplicateOf };
    if (isSupabaseMode()) {
      const stored = await patchHouseholdFlags(id, { possible_duplicate: false, duplicate_of: null });
      if (!stored) return { ok: true, warning: "Duplicate flags are stored after migration 008 is applied." };
      if (pair) await setNotDuplicatePair(household.orgId, pair[0], pair[1], true);
    } else applyDemo((draft) => {
      const row = draft.households.find((item) => item.id === id);
      if (row) {
        row.possibleDuplicate = false;
        row.duplicateOf = null;
      }
    });
    return { ok: true, undo: { type: "flags", id, possibleDuplicate: previous.possibleDuplicate, duplicateOf: previous.duplicateOf, pair } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not clear that flag." };
  }
}


export async function savePreplannerEntry(
  actor: User,
  input: {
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
  },
): Promise<ActionResult<{ id: string }>> {
  try {
    assert(perms(actor).canEdit || perms(actor).canLogVisit, "You don't have permission to add to the Pre-planner.");
    const reachedDate = input.reachedDate.trim();
    const reachedTimeRaw = input.reachedTime.trim();
    assert(/^\d{4}-\d{2}-\d{2}$/.test(reachedDate), "Pick when you reached out (the date).");
    const reachedMatch = reachedTimeRaw.match(/^(\d{1,2}):(\d{2})/);
    if (!reachedMatch) throw new Error("Pick when you reached out (the time).");
    const reachedTime = `${String(Number(reachedMatch[1])).padStart(2, "0")}:${reachedMatch[2]}`;
    const reachedHow = parseReachedHows(input.reachedHow);
    if (!reachedHow.length) throw new Error("Pick how you reached them.");
    const followUpHow = parseReachedHow(input.followUpHow || reachedHow[0] || "phone");
    const requestedDate = (input.requestedDate ?? "").trim();
    const requestedRaw = (input.requestedTime ?? "").trim();
    let requestedTime = "";
    if (requestedRaw) {
      const requestedMatch = requestedRaw.match(/^(\d{1,2}):(\d{2})/);
      if (!requestedMatch) throw new Error("Pick the visit time.");
      requestedTime = `${String(Number(requestedMatch[1])).padStart(2, "0")}:${requestedMatch[2]}`;
    }
    if (requestedDate && !/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) throw new Error("Pick the visit date.");
    const db = await loadDatabase();
    const household = db.households.find((item) => item.id === input.householdId);
    assert(household, "That contact is no longer here.");
    const existing = input.id ? (db.preplannerEntries ?? []).find((item) => item.id === input.id) : undefined;
    const stage = parseStage(input.stage ?? existing?.stage);
    if (stage === "confirmed") {
      assert(requestedDate && requestedTime, "A confirmed visit needs a date and time.");
    }
    const projectId = (input.projectId !== undefined ? input.projectId : existing?.projectId) || null;
    const noteText = (input.notes ?? "").trim();
    let notesLog = existing?.notesLog ?? [];
    if (noteText && !existing) notesLog = appendNote([], noteText, actor.name);
    else if (noteText && existing && noteText !== existing.notes && !existing.notesLog.some((item) => item.text === noteText)) {
      notesLog = appendNote(existing.notesLog, noteText, actor.name);
    } else if (existing) notesLog = existing.notesLog;
    const entry: PreplannerEntry = {
      id: existing?.id ?? newId(),
      orgId: actor.orgId,
      householdId: input.householdId,
      stage,
      reachedDate,
      reachedTime,
      reachedHow,
      followUpHow,
      requestedDate: requestedDate || existing?.requestedDate || "",
      requestedTime: requestedTime || existing?.requestedTime || "",
      notes: noteText || existing?.notes || notesLog.map((item) => item.text).join("\n\n"),
      notesLog,
      projectId,
      scheduledAt: existing?.scheduledAt ?? null,
      scheduledDayId: existing?.scheduledDayId ?? null,
      createdBy: existing?.createdBy ?? actor.id,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    if (isSupabaseMode()) await writePreplannerEntry(entry);
    else applyDemo((draft) => {
      const list = draft.preplannerEntries ?? [];
      const index = list.findIndex((item) => item.id === entry.id);
      if (index >= 0) list[index] = entry;
      else list.push(entry);
      draft.preplannerEntries = list;
    });
    return { ok: true, data: { id: entry.id } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save the Pre-planner entry." };
  }
}

export async function deletePreplannerEntry(actor: User, id: string): Promise<ActionResult> {
  try {
    assert(perms(actor).canEdit || perms(actor).canLogVisit, "You don't have permission to change the Pre-planner.");
    if (isSupabaseMode()) await removePreplannerEntry(id);
    else applyDemo((draft) => {
      draft.preplannerEntries = (draft.preplannerEntries ?? []).filter((item) => item.id !== id);
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not remove that entry." };
  }
}

/** Removes several entries from the Pre-planner list only. The contacts themselves are never touched. */
export async function deletePreplannerEntries(actor: User, ids: string[]): Promise<ActionResult> {
  try {
    assert(perms(actor).canEdit || perms(actor).canLogVisit, "You don't have permission to change the Pre-planner.");
    const unique = [...new Set(ids)].slice(0, 500);
    assert(unique.length, "Select at least one entry.");
    for (const id of unique) {
      if (isSupabaseMode()) await removePreplannerEntry(id);
    }
    if (!isSupabaseMode()) {
      const gone = new Set(unique);
      applyDemo((draft) => {
        draft.preplannerEntries = (draft.preplannerEntries ?? []).filter((item) => !gone.has(item.id));
      });
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not remove those entries." };
  }
}

export async function confirmPreplannerVisit(
  actor: User,
  input: { id: string; requestedDate: string; requestedTime: string; notes?: string },
): Promise<ActionResult> {
  try {
    assert(perms(actor).canEdit || perms(actor).canLogVisit, "You don't have permission to change the Pre-planner.");
    const date = input.requestedDate.trim();
    const timeMatch = input.requestedTime.trim().match(/^(\d{1,2}):(\d{2})/);
    assert(/^\d{4}-\d{2}-\d{2}$/.test(date), "Pick the visit date.");
    if (!timeMatch) throw new Error("Pick the visit time.");
    const requestedTime = `${String(Number(timeMatch[1])).padStart(2, "0")}:${timeMatch[2]}`;
    const db = await loadDatabase();
    const existing = (db.preplannerEntries ?? []).find((item) => item.id === input.id);
    assert(existing, "That Pre-planner entry is no longer here.");
    const notesLog = input.notes?.trim() ? appendNote(existing.notesLog ?? [], input.notes.trim(), actor.name) : (existing.notesLog ?? []);
    const entry: PreplannerEntry = {
      ...existing,
      stage: "confirmed",
      requestedDate: date,
      requestedTime,
      notes: notesLog.map((item) => item.text).join("\n\n") || existing.notes,
      notesLog,
    };
    if (isSupabaseMode()) await writePreplannerEntry(entry);
    else applyDemo((draft) => {
      const list = draft.preplannerEntries ?? [];
      const index = list.findIndex((item) => item.id === input.id);
      if (index >= 0) list[index] = entry;
      draft.preplannerEntries = list;
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not confirm that visit." };
  }
}

export async function markPreplannerScheduled(actor: User, id: string, dayId: string): Promise<ActionResult> {
  try {
    assert(perms(actor).canEdit || perms(actor).canLogVisit, "You don't have permission to change the Pre-planner.");
    const db = await loadDatabase();
    const existing = (db.preplannerEntries ?? []).find((item) => item.id === id);
    assert(existing, "That Pre-planner entry is no longer here.");
    const entry: PreplannerEntry = { ...existing, scheduledAt: new Date().toISOString(), scheduledDayId: dayId };
    if (isSupabaseMode()) await writePreplannerEntry(entry);
    else applyDemo((draft) => {
      const list = draft.preplannerEntries ?? [];
      const index = list.findIndex((item) => item.id === id);
      if (index >= 0) list[index] = entry;
      draft.preplannerEntries = list;
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not mark that visit as scheduled." };
  }
}

export async function mergeContacts(actor: User, sourceId: string, targetId: string): Promise<ActionResult> {
  try {
    assert(perms(actor).canEdit, "You don't have permission to edit contacts.");
    assert(sourceId !== targetId, "Choose a different contact to merge into.");
    const db = await loadDatabase();
    const source = snapshotContact(db, sourceId);
    const target = snapshotContact(db, targetId);
    assert(source && target, "That contact is no longer here.");
    if (isSupabaseMode()) {
      try {
        await moveHouseholdVisits(sourceId, targetId);
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (!tableMissing(message)) throw error;
        for (const visit of source.contactVisits) await writeContactVisit({ ...visit, householdId: targetId }, false);
        for (const visit of source.visits) await writeVisit({ ...visit, householdId: targetId }, false);
      }
      try {
        await moveHouseholdPreplanner(sourceId, targetId);
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (!tableMissing(message) && !/does not exist|schema cache/i.test(message)) throw error;
      }
      const kept = keepLostMergeValues(source, target);
      if (kept.restored.length) {
        const withNote = keepLostMergeValues(source, target, {
          note: `Kept from merged contact ${source.household.name.trim() || "the other card"}: ${kept.restored.join(", ")}.`,
        });
        await writeHousehold(withNote.household, withNote.people, false);
      }
      const mode = await markHouseholdsDeleted([sourceId], true);
      if (mode === "missing") await removeHousehold(sourceId);
    } else {
      applyDemo((draft) => {
        for (const visit of draft.contactVisits ?? []) {
          if (visit.householdId === sourceId) visit.householdId = targetId;
        }
        for (const visit of draft.visits) {
          if (visit.householdId === sourceId) visit.householdId = targetId;
        }
        for (const entry of draft.preplannerEntries ?? []) {
          if (entry.householdId === sourceId) entry.householdId = targetId;
        }
        const kept = keepLostMergeValues(source, target);
        const index = draft.households.findIndex((item) => item.id === targetId);
        if (index >= 0 && kept.restored.length) draft.households[index] = kept.household;
        if (kept.restored.length) {
          draft.people = draft.people.filter((person) => person.householdId !== targetId).concat(kept.people);
        }
        draft.households = draft.households.filter((household) => household.id !== sourceId);
        draft.people = draft.people.filter((person) => person.householdId !== sourceId);
      });
    }
    return { ok: true, undo: { type: "merge", source, target } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not merge those contacts." };
  }
}

export async function saveOrganization(actor: User, input: OrgInput): Promise<ActionResult> {
  try {
    assert(actor.role === "admin" && perms(actor).canManage, "Only an admin can change organization settings.");
    const db = await loadDatabase();
    const geocoded = geocodeAddress(input.city, input.state, input.street);
    const houseLat = geocoded?.lat ?? db.organization.lat;
    const houseLng = geocoded?.lng ?? db.organization.lng;
    const startLat = input.useHouseAsStart ? houseLat : numberOrNull(input.startLat) ?? houseLat;
    const startLng = input.useHouseAsStart ? houseLng : numberOrNull(input.startLng) ?? houseLng;
    const org = {
      ...db.organization,
      name: input.name.trim() || db.organization.name,
      chabadHouseName: input.chabadHouseName.trim(),
      street: input.street.trim(),
      city: input.city.trim(),
      state: input.state.trim(),
      zip: input.zip.trim(),
      country: input.country.trim() || "USA",
      lat: houseLat,
      lng: houseLng,
      startLat,
      startLng,
      defaultState: input.defaultState.trim().toUpperCase(),
    };
    if (isSupabaseMode()) await writeOrganization(org);
    else applyDemo((draft) => {
      draft.organization = org;
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save settings." };
  }
}

export async function saveCategory(actor: User, input: CategoryInput): Promise<ActionResult> {
  try {
    assert(perms(actor).canManage, "Only an admin can change categories.");
    assert(input.name.trim(), "Name the category.");
    const db = await loadDatabase();
    const existing = input.id ? db.categories.find((category) => category.id === input.id) : undefined;
    const interval = input.kind === "scheduled" && input.name.trim().toLowerCase() !== "none" ? Number(input.intervalDays) : null;
    if (input.kind === "scheduled" && input.name.trim().toLowerCase() !== "none") {
      assert(interval && interval > 0, "Enter how many days between visits.");
    }
    const category: Category = {
      id: existing?.id ?? newId(),
      orgId: actor.orgId,
      name: input.name.trim(),
      kind: input.kind,
      intervalDays: interval && interval > 0 ? interval : null,
    };
    if (isSupabaseMode()) await writeCategory(category);
    else applyDemo((draft) => {
      const index = draft.categories.findIndex((item) => item.id === category.id);
      if (index >= 0) draft.categories[index] = category;
      else draft.categories.push(category);
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save the category." };
  }
}

export async function deleteCategory(actor: User, id: string): Promise<ActionResult> {
  try {
    assert(perms(actor).canManage, "Only an admin can change categories.");
    if (isSupabaseMode()) await removeCategory(id);
    else applyDemo((draft) => {
      draft.categories = draft.categories.filter((category) => category.id !== id);
      for (const household of draft.households) {
        if (household.scheduleCategoryId === id) household.scheduleCategoryId = null;
        household.categoryIds = household.categoryIds.filter((categoryId) => categoryId !== id);
      }
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not delete the category." };
  }
}


export type OutreachTemplateInput = {
  id?: string;
  name: string;
  subject: string;
  email: string;
  sms: string;
};


export async function saveDomainSender(actor: User, input: { id?: string; email: string; fromName: string }): Promise<ActionResult<{ id: string }>> {
  try {
    assert(actor.role === "admin" && perms(actor).canManage, "Only an admin can change domain senders.");
    const email = input.email.trim().toLowerCase();
    assert(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), "Enter a valid From address.");
    const db = await loadDatabase();
    const existing = input.id ? (db.domainSenders ?? []).find((item) => item.id === input.id) : (db.domainSenders ?? []).find((item) => item.email.toLowerCase() === email);
    const sender: DomainSender = {
      id: existing?.id ?? newId(),
      orgId: actor.orgId,
      email,
      fromName: input.fromName.trim(),
      sortOrder: existing?.sortOrder ?? ((db.domainSenders ?? []).reduce((max, item) => Math.max(max, item.sortOrder), 0) + 1),
    };
    if (isSupabaseMode()) await writeDomainSender(sender);
    else applyDemo((draft) => {
      const list = draft.domainSenders ?? [];
      const index = list.findIndex((item) => item.id === sender.id);
      if (index >= 0) list[index] = sender;
      else list.push(sender);
      draft.domainSenders = list;
    });
    return { ok: true, data: { id: sender.id } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save that sender." };
  }
}

export async function deleteDomainSender(actor: User, id: string): Promise<ActionResult> {
  try {
    assert(actor.role === "admin" && perms(actor).canManage, "Only an admin can change domain senders.");
    if (isSupabaseMode()) await removeDomainSender(id);
    else applyDemo((draft) => {
      draft.domainSenders = (draft.domainSenders ?? []).filter((item) => item.id !== id);
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not remove that sender." };
  }
}

export async function disconnectGmailAccount(actor: User, id: string): Promise<ActionResult> {
  try {
    if (isSupabaseMode()) await deleteGmailAccountRow(id);
    else applyDemo((draft) => {
      draft.gmailAccounts = (draft.gmailAccounts ?? []).filter((item) => item.id !== id || item.userId !== actor.id);
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not disconnect that Google account." };
  }
}

export async function sendOutreachEmail(
  actor: User,
  input: {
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
  },
): Promise<ActionResult> {
  const fromAddress = input.fromAddress.trim();
  const to = input.to.trim();
  const subject = input.subject.trim();
  const log = async (status: string, error?: string, body = input.body) => {
    await logOutreachSend(actor, {
      mode: "email",
      templateId: input.templateId,
      templateName: input.templateName,
      subject,
      body,
      recipientCount: 1,
      fromAddress,
      method: input.method,
      toAddress: to,
      status,
      error,
      householdId: input.householdId,
      personId: input.personId,
    });
  };
  try {
    assert(perms(actor).canMessage, "You don't have permission to send email from the CRM.");
    assert(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to), "That recipient address is not valid.");
    assert(subject, "Give the email a subject.");
    const db = await loadDatabase();
    if (input.personId) {
      const person = db.people.find((item) => item.id === input.personId);
      if (person?.emailOptOut) {
        await log("skipped", "Opted out");
        return { ok: false, error: "This person has opted out of email." };
      }
    }
    if (!isSupabaseMode()) {
      await log("failed", "Email sending needs the live CRM.");
      return { ok: false, error: "Email sending needs the live CRM." };
    }
    let body = input.body;
    if (input.method === "resend") {
      const { unsubscribeUrlFor, sendViaResend, withUnsubscribeFooter } = await import("@/lib/mail-send");
      if (input.personId) {
        const url = await unsubscribeUrlFor(input.personId, to);
        body = withUnsubscribeFooter(body, url);
      }
      const sender = (db.domainSenders ?? []).find((item) => item.email.toLowerCase() === fromAddress.toLowerCase());
      await sendViaResend({
        fromName: input.fromName?.trim() || sender?.fromName || "",
        fromEmail: sender?.email || fromAddress,
        to,
        subject,
        body,
      });
    } else {
      const { sendViaGmail } = await import("@/lib/mail-send");
      assert(input.gmailAccountId, "Pick a connected Gmail account.");
      const secrets = await gmailAccountSecrets(input.gmailAccountId);
      assert(secrets, "That Gmail account is no longer connected.");
      const from = secrets.email || fromAddress;
      await sendViaGmail({ cipher: secrets.cipher, iv: secrets.iv, from, to, subject, body });
      try { await touchGmailAccount(input.gmailAccountId); } catch { /* still sent */ }
    }
    await log("sent", undefined, body);
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not send that email.";
    try { await log("failed", message); } catch { /* ignore log failure */ }
    return { ok: false, error: message };
  }
}

export async function saveOutreachTemplate(actor: User, input: OutreachTemplateInput): Promise<ActionResult<{ id: string }>> {
  try {
    assert(perms(actor).canManage, "Only an admin can change email templates.");
    assert(input.name.trim(), "Name the template.");
    const db = await loadDatabase();
    const existing = input.id && /^[0-9a-f-]{36}$/i.test(input.id) ? (db.outreachTemplates ?? []).find((item) => item.id === input.id) : undefined;
    const others = (db.outreachTemplates ?? []).filter((item) => item.id !== existing?.id);
    const template: OutreachTemplate = {
      id: existing?.id ?? newId(),
      orgId: actor.orgId,
      name: input.name.trim(),
      subject: input.subject.trim(),
      email: input.email.trim(),
      sms: input.sms.trim(),
      sortOrder: existing?.sortOrder ?? (others.reduce((max, item) => Math.max(max, item.sortOrder), 0) + 1),
    };
    if (isSupabaseMode()) await writeOutreachTemplate(template);
    else applyDemo((draft) => {
      const list = draft.outreachTemplates ?? [];
      const index = list.findIndex((item) => item.id === template.id);
      if (index >= 0) list[index] = template;
      else list.push(template);
      draft.outreachTemplates = list;
    });
    return { ok: true, data: { id: template.id } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save the template." };
  }
}

export async function deleteOutreachTemplate(actor: User, id: string): Promise<ActionResult> {
  try {
    assert(perms(actor).canManage, "Only an admin can change email templates.");
    if (isSupabaseMode()) await removeOutreachTemplate(id);
    else applyDemo((draft) => {
      draft.outreachTemplates = (draft.outreachTemplates ?? []).filter((item) => item.id !== id);
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not delete the template." };
  }
}


export async function saveOutreachSender(actor: User, input: { id?: string; email: string; isGoogle?: boolean }): Promise<ActionResult<{ id: string }>> {
  try {
    assert(perms(actor).canOutreach, "You don't have permission to send outreach.");
    const email = input.email.trim().toLowerCase();
    assert(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), "Enter a valid email address.");
    const db = await loadDatabase();
    const existing = (db.outreachSenders ?? []).find((item) => item.id === input.id || item.email.toLowerCase() === email);
    const sender: OutreachSender = {
      id: existing?.id ?? input.id ?? newId(),
      orgId: actor.orgId,
      userId: actor.id,
      email,
      isGoogle: Boolean(input.isGoogle) || /@(gmail|googlemail)\.com$/i.test(email),
      lastUsedAt: existing?.lastUsedAt ?? null,
    };
    if (isSupabaseMode()) await writeOutreachSender(sender);
    else applyDemo((draft) => {
      const list = (draft.outreachSenders ?? []).filter((item) => item.id !== sender.id && !(item.userId === actor.id && item.email.toLowerCase() === email));
      list.push(sender);
      draft.outreachSenders = list;
    });
    return { ok: true, data: { id: sender.id } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save that address." };
  }
}

export async function deleteOutreachSender(actor: User, id: string): Promise<ActionResult> {
  try {
    assert(perms(actor).canOutreach, "You don't have permission to send outreach.");
    if (isSupabaseMode()) await removeOutreachSender(id);
    else applyDemo((draft) => {
      draft.outreachSenders = (draft.outreachSenders ?? []).filter((item) => item.id !== id);
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not remove that address." };
  }
}


export async function saveOutreachTextSettings(actor: User, input: { textFrom: TextFromMode; googleVoiceNumber?: string }): Promise<ActionResult> {
  try {
    assert(perms(actor).canOutreach, "You don't have permission to send outreach.");
    const settings: OutreachTextSettings = {
      userId: actor.id,
      orgId: actor.orgId,
      textFrom: input.textFrom === "google_voice" ? "google_voice" : "sms",
      googleVoiceNumber: (input.googleVoiceNumber ?? "").trim(),
    };
    if (settings.textFrom === "google_voice") {
      assert(settings.googleVoiceNumber, "Enter your Google Voice number.");
    }
    if (isSupabaseMode()) await writeOutreachTextSettings(settings);
    else applyDemo((draft) => {
      draft.outreachText = settings;
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save the text setting." };
  }
}

export async function logOutreachSend(
  actor: User,
  input: { mode: string; templateId?: string; templateName?: string; subject: string; body: string; recipientCount: number; fromAddress?: string; method?: string; toAddress?: string; status?: string; error?: string; householdId?: string; personId?: string },
): Promise<ActionResult> {
  try {
    assert(perms(actor).canOutreach, "You don't have permission to send outreach.");
    if (isSupabaseMode()) {
      await writeOutreachSend({
        orgId: actor.orgId,
        actorId: actor.id,
        mode: input.mode,
        templateId: input.templateId,
        templateName: input.templateName,
        subject: input.subject,
        body: input.body,
        recipientCount: input.recipientCount,
        fromAddress: input.fromAddress,
        method: input.method,
        toAddress: input.toAddress,
        status: input.status,
        error: input.error,
        householdId: input.householdId,
        personId: input.personId,
      });
      const from = input.fromAddress?.trim().toLowerCase();
      if (from) {
        const db = await loadDatabase();
        const sender = (db.outreachSenders ?? []).find((item) => item.userId === actor.id && item.email.toLowerCase() === from);
        if (sender) await writeOutreachSender({ ...sender, lastUsedAt: new Date().toISOString() });
      }
    } else if (input.fromAddress) {
      const from = input.fromAddress.trim().toLowerCase();
      const used = new Date().toISOString();
      applyDemo((draft) => {
        const list = draft.outreachSenders ?? [];
        const index = list.findIndex((item) => item.userId === actor.id && item.email.toLowerCase() === from);
        if (index >= 0) list[index] = { ...list[index]!, lastUsedAt: used };
        draft.outreachSenders = list;
      });
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not log that outreach." };
  }
}

export async function saveProject(actor: User, input: ProjectInput): Promise<ActionResult> {
  try {
    assert(perms(actor).canManage, "Only an admin can change projects.");
    assert(input.name.trim(), "Name the project.");
    const db = await loadDatabase();
    const existing = input.id ? db.projects.find((project) => project.id === input.id) : undefined;
    const project = { id: existing?.id ?? newId(), orgId: actor.orgId, name: input.name.trim() };
    if (isSupabaseMode()) await writeProject(project);
    else applyDemo((draft) => {
      const index = draft.projects.findIndex((item) => item.id === project.id);
      if (index >= 0) draft.projects[index] = project;
      else draft.projects.push(project);
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save the project." };
  }
}

export async function deleteProject(actor: User, id: string): Promise<ActionResult> {
  try {
    assert(perms(actor).canManage, "Only an admin can change projects.");
    if (isSupabaseMode()) await removeProject(id);
    else applyDemo((draft) => {
      draft.projects = draft.projects.filter((project) => project.id !== id);
      for (const household of draft.households) if (household.projectId === id) household.projectId = null;
      for (const route of draft.routes) if (route.projectId === id) route.projectId = null;
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not delete the project." };
  }
}

export async function saveCustomField(actor: User, input: FieldInput): Promise<ActionResult> {
  try {
    assert(perms(actor).canManage, "Only an admin can change custom fields.");
    assert(input.name.trim(), "Name the field.");
    const db = await loadDatabase();
    const existing = input.id ? db.customFields.find((field) => field.id === input.id) : undefined;
    const options = input.options.split(",").map((option) => option.trim()).filter(Boolean);
    if (input.fieldType === "select") assert(options.length, "Add at least one choice, separated by commas.");
    const field = {
      id: existing?.id ?? newId(),
      orgId: actor.orgId,
      name: input.name.trim(),
      fieldType: input.fieldType,
      options: input.fieldType === "select" ? options : [],
    };
    if (isSupabaseMode()) await writeField(field);
    else applyDemo((draft) => {
      const index = draft.customFields.findIndex((item) => item.id === field.id);
      if (index >= 0) draft.customFields[index] = field;
      else draft.customFields.push(field);
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save the field." };
  }
}

export async function deleteCustomField(actor: User, id: string): Promise<ActionResult> {
  try {
    assert(perms(actor).canManage, "Only an admin can change custom fields.");
    const db = await loadDatabase();
    if (isSupabaseMode()) {
      const supabaseWrites = db.households.filter((household) => household.customFields[id] != null);
      for (const household of supabaseWrites) {
        const customFields = { ...household.customFields };
        delete customFields[id];
        await writeHousehold({ ...household, customFields }, db.people.filter((person) => person.householdId === household.id), false);
      }
      await removeField(id);
    } else {
      applyDemo((draft) => {
        draft.customFields = draft.customFields.filter((field) => field.id !== id);
        for (const household of draft.households) delete household.customFields[id];
      });
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not delete the field." };
  }
}

export async function readNotifications(actor: User): Promise<ActionResult> {
  try {
    const db = await loadDatabase();
    const ids = db.notifications.map((note) => note.id);
    if (isSupabaseMode()) await markAllRead(actor.id, ids);
    else applyDemo((draft) => {
      for (const note of draft.notifications) {
        if (!note.readBy.includes(actor.id)) note.readBy.push(actor.id);
      }
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not update notifications." };
  }
}

export async function resetDemoData(actor: User): Promise<ActionResult> {
  try {
    assert(!isSupabaseMode(), "Reset is only for the local preview. Use the seed script for Supabase.");
    assert(perms(actor).canManage, "Only an admin can reset the sample data.");
    resetDemo();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not reset." };
  }
}
