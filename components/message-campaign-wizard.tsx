"use client";

import { isOffline, OFFLINE_TEXTING } from "@/lib/offline/client";
import { isDeferred } from "@/lib/defer";
import { useEffect, useMemo, useState, useTransition } from "react";
import { usePractice } from "@/components/practice-provider";
import { startBulkSend, useBulkJob } from "@/components/bulk-send-tracker";
import { Notice } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useUndoToast } from "@/components/undo-toast";
import { defaultStatesOverlap, planCampaignAudience, channelFamily, channelTypeLabel, withinWhatsAppWindow, type MessageFamily } from "@/lib/messaging";
import { fillPlaceholders, templatesOrDefault } from "@/lib/outreach";
import { defaultPreplannerProjectId } from "@/lib/preplanner";
import { isSummerHome, isTaggedContact } from "@/lib/contact-tags";
import { summerSettingFor } from "@/lib/summer-default";
import { greetingFirstName } from "@/lib/whatsapp";
import type { AppData, HouseholdView, MessagingChannelType } from "@/lib/types";

type Step = "setup" | "preview" | "confirm" | "sending" | "done";

export function MessageCampaignWizard({
  open,
  households,
  data,
  projectId,
  state,
  onClose,
}: {
  open: boolean;
  households: HouseholdView[];
  data: AppData;
  projectId?: string | null;
  state?: string | null;
  onClose: () => void;
}) {
  const announce = useUndoToast();
  const practice = usePractice();
  const catalog = templatesOrDefault(data.outreachTemplates);
  const channels = (data.messagingChannels ?? []).filter((item) => item.status === "active");
  const [step, setStep] = useState<Step>("setup");
  const [selectedTypes, setSelectedTypes] = useState<MessagingChannelType[]>([]);
  const [templateId, setTemplateId] = useState(catalog[0]?.id ?? "");
  const [subjects, setSubjects] = useState<Record<string, string>>({});
  const [bodies, setBodies] = useState<Record<string, string>>({});
  const [waTemplate, setWaTemplate] = useState("");
  const [skipAlready, setSkipAlready] = useState(true);
  const [skipLandlines, setSkipLandlines] = useState(true);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  const [results, setResults] = useState<{ name: string; ok: boolean; error?: string }[]>([]);
  const [pending, start] = useTransition();
  const [jobId, setJobId] = useState<string | null>(null);
  const job = useBulkJob(jobId);
  useEffect(() => {
    if (!job) return;
    setResults((job.results ?? []).map((item) => ({ name: item.name, ok: item.ok, error: item.error ?? undefined })));
    if (job.status !== "running") setStep("done");
  }, [job]);
  const setup = data.mailSetup;
  const project = projectId || defaultPreplannerProjectId(data.projects);
  const summerSetting = summerSettingFor(data.projectSummerSettings, project, state);
  const [excludeSummer, setExcludeSummer] = useState(summerSetting ? !summerSetting.includeSummer : false);
  const [skipIds, setSkipIds] = useState<Set<string>>(new Set());
  // Never message removed contacts (Not Jewish, Probably doesn't exist, Deceased, Moved); summer homes follow the project setting.
  const summerCount = households.filter((house) => !isTaggedContact(house.tags ?? []) && isSummerHome(house.tags)).length;
  const audience = useMemo(
    () => households.filter((house) => !isTaggedContact(house.tags ?? []) && !isDeferred(house) && !(excludeSummer && isSummerHome(house.tags))),
    [households, excludeSummer],
  );

  const readyTypes = useMemo(() => {
    return (["email_resend", "email_gmail", "sms_twilio", "whatsapp_twilio"] as MessagingChannelType[]).filter((type) => {
      if (type === "email_gmail") return Boolean(setup.gmail && (channels.some((item) => item.type === type) || data.gmailAccounts.length));
      if (type === "email_resend") return Boolean(setup.resend && (channels.some((item) => item.type === type) || data.domainSenders.length));
      if (type === "sms_twilio") return Boolean(setup.sms);
      return Boolean(setup.whatsapp);
    });
  }, [channels, data.domainSenders.length, data.gmailAccounts.length, setup]);

  const people = useMemo(() => {
    return audience.flatMap((house) =>
      (house.people ?? []).map((person) => ({
        ...person,
        householdId: house.id,
        householdName: house.name,
      })),
    );
  }, [audience]);

  const families = selectedTypes.map((type) => channelFamily(type)).filter((item, index, list) => list.indexOf(item) === index) as MessageFamily[];

  const fullPlan = useMemo(
    () => planCampaignAudience({
      people,
      families: families.length ? families : ["email"],
      skipAlready,
      projectId: project,
      facts: data.contactedFacts ?? [],
      allowLandlines: !skipLandlines,
    }),
    [people, families, skipAlready, project, data.contactedFacts, skipLandlines],
  );
  // People the sender chose to leave out in the preview stay visible there but are not sent.
  const plan = useMemo(() => ({
    ready: fullPlan.ready.filter((item) => !skipIds.has(item.person.id)),
    skipped: [
      ...fullPlan.ready.filter((item) => skipIds.has(item.person.id)).map((item) => ({ householdId: item.person.householdId, name: item.person.householdName, reason: "no-address" as const, detail: "Left out by you" })),
      ...fullPlan.skipped,
    ],
  }), [fullPlan, skipIds]);

  useEffect(() => {
    if (!open) return;
    const first = readyTypes[0];
    setSelectedTypes(first ? [first] : []);
    const tmpl = catalog[0];
    setTemplateId(tmpl?.id ?? "");
    setSubjects({ email: tmpl?.subject ?? "" });
    setBodies({
      email: tmpl?.email ?? "",
      sms: tmpl?.sms ?? "",
      whatsapp: tmpl?.sms ?? "",
    });
    setSkipAlready(true);
    setSkipLandlines(true);
    setExcludeSummer(summerSetting ? !summerSetting.includeSummer : false);
    setSkipIds(new Set());
    setIndex(0);
    setResults([]);
    setError("");
    setStep("setup");
    setJobId(null);
    setWaTemplate("");
  }, [open]);

  const current = fullPlan.ready[index];

  // Count people (never phone numbers); the parentheses show how many messages will really go out, one per person per channel.
  const selectedPeople = new Set(people.map((person) => person.id)).size;
  const sendCounts = families.map((family) => {
    const count = plan.ready.filter((item) => item.family === family).length;
    const noun = family === "sms" ? (count === 1 ? "text" : "texts") : family === "email" ? (count === 1 ? "email" : "emails") : (count === 1 ? "WhatsApp message" : "WhatsApp messages");
    return `${count} ${noun}`;
  });
  const audienceLine = `${selectedPeople} ${selectedPeople === 1 ? "person" : "people"} selected${state && state !== "ALL" ? ` in ${state}` : ""} (${sendCounts.length ? `${sendCounts.join(" and ")} will go out` : "pick a channel"}).`;

  function toggleType(type: MessagingChannelType) {
    setSelectedTypes((current) => (current.includes(type) ? current.filter((item) => item !== type) : [...current, type]));
  }

  function previewText(family: MessageFamily, personName: string, house: HouseholdView | undefined, raw: string, subject?: string) {
    const [, ...rest] = (personName || house?.name || "").split(" ");
    return fillPlaceholders(raw, {
      // Same greeting as the rest of the CRM: "Hi Richard", "Hi Mr. and Mrs. Smith", never "Hi Mr.".
      firstName: greetingFirstName(personName || house?.name || ""),
      lastName: rest.join(" "),
      fullName: personName || house?.name || "",
      state: house?.state ?? "",
      city: house?.city ?? "",
      address: house?.street ?? "",
      email: "",
      phone: "",
      zip: house?.zip ?? "",
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-heading text-foreground">
            {step === "done" ? "Send results" : step === "sending" ? (job ? `Sending ${job.sent + job.failed} of ${job.total}…` : "Sending…") : step === "confirm" ? "Confirm send" : step === "preview" ? "Preview each message" : "Message this state"}
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{audienceLine}</p>
        {error ? <Notice>{error}</Notice> : null}

        {step === "setup" ? (
          <div className="grid gap-3">
            <fieldset>
              <legend className="text-sm text-muted-foreground">Channels</legend>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {(["email_resend", "email_gmail", "sms_twilio", "whatsapp_twilio"] as MessagingChannelType[]).map((type) => {
                  const ready = readyTypes.includes(type);
                  const checked = selectedTypes.includes(type);
                  return (
                    <label key={type} className={`inline-flex min-h-11 items-center rounded-full px-3 text-sm ring-1 ${checked ? "bg-primary text-primary-foreground ring-primary" : "bg-card ring-input"} ${!ready ? "opacity-60" : ""}`}>
                      <input type="checkbox" className="sr-only" disabled={!ready} checked={checked} onChange={() => toggleType(type)} />
                      {channelTypeLabel(type)}{!ready ? " · Setup needed" : ""}
                    </label>
                  );
                })}
              </div>
            </fieldset>
            {!readyTypes.length ? (
              <Notice>Setup needed: an admin has to add the Google, Resend, or Twilio credentials, then connect a channel in Settings.</Notice>
            ) : null}
            <label className="grid gap-1 text-sm">
              <span className="text-muted-foreground">Template</span>
              <select className="h-11 rounded-xl border bg-card px-3 text-sm" value={templateId} onChange={(event) => {
                const id = event.target.value;
                setTemplateId(id);
                const tmpl = catalog.find((item) => item.id === id);
                if (tmpl) {
                  setSubjects({ email: tmpl.subject });
                  setBodies({ email: tmpl.email, sms: tmpl.sms, whatsapp: tmpl.sms });
                }
              }}>
                {catalog.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            {selectedTypes.some((type) => channelFamily(type) === "email") ? (
              <>
                <label className="grid gap-1 text-sm">
                  <span className="text-muted-foreground">Email subject</span>
                  <Input value={subjects.email ?? ""} onChange={(event) => setSubjects((current) => ({ ...current, email: event.target.value }))} />
                </label>
                <label className="grid gap-1 text-sm">
                  <span className="text-muted-foreground">Email message</span>
                  <Textarea className="min-h-28" value={bodies.email ?? ""} onChange={(event) => setBodies((current) => ({ ...current, email: event.target.value }))} />
                </label>
              </>
            ) : null}
            {selectedTypes.some((type) => channelFamily(type) === "sms") ? (
              <label className="grid gap-1 text-sm">
                <span className="text-muted-foreground">Text message</span>
                <Textarea className="min-h-24" value={bodies.sms ?? ""} onChange={(event) => setBodies((current) => ({ ...current, sms: event.target.value }))} />
              </label>
            ) : null}
            {selectedTypes.some((type) => channelFamily(type) === "whatsapp") ? (
              <>
                <label className="grid gap-1 text-sm">
                  <span className="text-muted-foreground">WhatsApp message (inside the 24-hour window)</span>
                  <Textarea className="min-h-24" value={bodies.whatsapp ?? ""} onChange={(event) => setBodies((current) => ({ ...current, whatsapp: event.target.value }))} />
                </label>
                <label className="grid gap-1 text-sm">
                  <span className="text-muted-foreground">WhatsApp template name or Content SID (required outside the 24-hour window)</span>
                  <Input value={waTemplate} onChange={(event) => setWaTemplate(event.target.value)} placeholder="HXxxx or template name" />
                </label>
              </>
            ) : null}
            {summerCount ? (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={excludeSummer} onChange={(event) => setExcludeSummer(event.target.checked)} />
                <span>Exclude summer homes ({summerCount})</span>
              </label>
            ) : null}
            {families.includes("sms") ? (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={skipLandlines} onChange={(event) => setSkipLandlines(event.target.checked)} />
                <span>Don’t send to landlines (on by default). Texts go to each person’s mobile number; people with only a landline or home line are skipped.</span>
              </label>
            ) : null}
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={skipAlready} onChange={(event) => setSkipAlready(event.target.checked)} />
              <span>Skip people already contacted (this project). On by default.</span>
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="button" className="min-h-11 rounded-full" disabled={!selectedTypes.length || !fullPlan.ready.length} onClick={() => { setIndex(0); setStep("preview"); }}>
                Preview ({fullPlan.ready.length})
              </Button>
              <Button type="button" variant="outline" className="min-h-11 rounded-full" onClick={onClose}>Cancel</Button>
            </div>
          </div>
        ) : null}

        {step === "preview" && current ? (
          <div className="grid gap-3">
            <p className="text-sm text-foreground">{current.person.householdName} · {current.person.name} · {channelTypeLabel(selectedTypes.find((type) => channelFamily(type) === current.family) ?? current.family)}</p>
            {current.family === "email" ? <Input value={previewText("email", current.person.name, households.find((h) => h.id === current.person.householdId), subjects.email ?? "")} readOnly /> : null}
            <Textarea className="min-h-32" readOnly value={previewText(current.family, current.person.name, households.find((h) => h.id === current.person.householdId), bodies[current.family] ?? "")} />
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={skipIds.has(current.person.id)}
                onChange={(event) => setSkipIds((prev) => {
                  const next = new Set(prev);
                  if (event.target.checked) next.add(current.person.id); else next.delete(current.person.id);
                  return next;
                })}
              />
              <span>Don&apos;t send to this person</span>
            </label>
            <p className="text-xs text-muted-foreground">{index + 1} of {fullPlan.ready.length}{skipIds.size ? ` · ${skipIds.size} left out` : ""}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={index === 0} onClick={() => setIndex((n) => Math.max(0, n - 1))}>Back</Button>
              {index < fullPlan.ready.length - 1 ? (
                <Button type="button" className="min-h-11 rounded-full" onClick={() => setIndex((n) => n + 1)}>Next</Button>
              ) : (
                <Button type="button" className="min-h-11 rounded-full" onClick={() => setStep("confirm")}>Continue</Button>
              )}
            </div>
          </div>
        ) : null}

        {step === "confirm" || step === "sending" || step === "done" ? (
          <div className="grid gap-3">
            <p className="text-sm text-foreground">Send {plan.ready.length} individual message{plan.ready.length === 1 ? "" : "s"} on {families.join(", ")}.</p>
            {step === "sending" ? (
              <p className="text-sm text-muted-foreground" role="status">
                You can close this window, messages will keep going through.{job ? ` ${job.sent} sent · ${job.failed} failed · ${job.total} total.` : ""}
              </p>
            ) : null}
            {plan.skipped.length ? (
              <div className="rounded-2xl bg-muted/50 p-3 text-sm">
                <p className="font-medium text-foreground">{plan.skipped.length} skipped</p>
                <ul className="mt-1 max-h-40 overflow-y-auto text-muted-foreground">
                  {plan.skipped.slice(0, 40).map((item, i) => (
                    <li key={`${item.householdId}-${item.reason}-${i}`}>{item.name}: {item.detail}</li>
                  ))}
                  {plan.skipped.length > 40 ? <li>…and {plan.skipped.length - 40} more</li> : null}
                </ul>
              </div>
            ) : null}
            {results.length ? (
              <ul className="max-h-40 overflow-y-auto text-sm">
                {results.map((item, i) => (
                  <li key={`${item.name}-${i}`} className={item.ok ? "text-foreground" : "text-red-600"}>{item.name}: {item.ok ? "Sent" : item.error}</li>
                ))}
              </ul>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {step === "confirm" ? (
                <Button
                  type="button"
                  className="min-h-11 rounded-full"
                  disabled={pending || !plan.ready.length}
                  onClick={() => start(async () => {
                    setStep("sending");
                    if (practice.active) {
                      announce({ ok: true }, "Practice mode — nothing was sent");
                      setResults(plan.ready.map((item) => ({ name: item.person.householdName, ok: true })));
                      setStep("done");
                      return;
                    }
                    const items = plan.ready.map((item) => {
                      const type = selectedTypes.find((candidate) => channelFamily(candidate) === item.family) ?? (item.family === "email" ? "email_resend" : item.family === "whatsapp" ? "whatsapp_twilio" : "sms_twilio");
                      const channel = channels.find((row) => row.type === type && defaultStatesOverlap(row.defaultStates, state));
                      const house = households.find((h) => h.id === item.person.householdId);
                      const body = previewText(item.family, item.person.name, house, bodies[item.family] ?? "");
                      const subject = item.family === "email" ? previewText("email", item.person.name, house, subjects.email ?? "") : undefined;
                      const thread = (data.messageThreads ?? []).find((t) => t.householdId === item.person.householdId && channelFamily(t.channelType) === "whatsapp");
                      const needsTemplate = item.family === "whatsapp" && !withinWhatsAppWindow(thread?.lastInboundAt);
                      return {
                        name: `${item.person.householdName} (${item.family === "sms" ? "text" : item.family})`,
                        channelId: channel?.id,
                        type,
                        to: item.address,
                        body,
                        subject,
                        householdId: item.person.householdId,
                        personId: item.person.id,
                        projectId: project,
                        templateName: needsTemplate ? waTemplate || undefined : undefined,
                        allowLandline: item.family === "sms" && !skipLandlines ? true : undefined,
                      };
                    });
                    // The server sends them one by one, so closing this window doesn't stop the send.
                    if (isOffline()) {
                      setError(OFFLINE_TEXTING);
                      setStep("confirm");
                      return;
                    }
                    const started = await startBulkSend(`${state && state !== "ALL" ? `${state} · ` : ""}${sendCounts.join(", ")}`, items);
                    if (!started.ok) {
                      setError(started.error);
                      setStep("confirm");
                      return;
                    }
                    setJobId(started.id);
                  })}
                >
                  Send
                </Button>
              ) : null}
              <Button type="button" variant="outline" className="min-h-11 rounded-full" onClick={onClose}>{step === "done" || step === "sending" ? "Close" : "Cancel"}</Button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
