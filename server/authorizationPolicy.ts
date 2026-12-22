import crypto from 'crypto';

export type Role = 'PATIENT' | 'DOCTOR' | 'HOSPITAL_STAFF' | 'INSURANCE_REVIEWER' | 'ADMIN';

export type Status =
  | 'DRAFT' | 'SUBMITTED' | 'AI_VALIDATION' | 'DOCUMENT_VERIFICATION' | 'READY_FOR_REVIEW'
  | 'UNDER_REVIEW' | 'ADDITIONAL_INFORMATION_REQUIRED' | 'RESUBMITTED' | 'APPROVED'
  | 'DENIED' | 'SCHEDULED' | 'COMPLETED' | 'APPEALED';

export interface Actor {
  id: string;
  role: Role;
  name: string;
  email?: string | null;
  mrn?: string | null;
  organization?: string | null;
}

export type PolicyError = { ok: false; status: number; error: string; message: string };

const STATUSES: Status[] = [
  'DRAFT', 'SUBMITTED', 'AI_VALIDATION', 'DOCUMENT_VERIFICATION', 'READY_FOR_REVIEW',
  'UNDER_REVIEW', 'ADDITIONAL_INFORMATION_REQUIRED', 'RESUBMITTED', 'APPROVED',
  'DENIED', 'SCHEDULED', 'COMPLETED', 'APPEALED'
];

const STAFF: Role[] = ['DOCTOR', 'HOSPITAL_STAFF', 'ADMIN'];
const REVIEW: Role[] = ['INSURANCE_REVIEWER', 'ADMIN'];
const INTAKE: Role[] = ['DOCTOR', 'HOSPITAL_STAFF', 'INSURANCE_REVIEWER', 'ADMIN'];
const DOC_UPLOADERS: Role[] = ['PATIENT', 'DOCTOR', 'HOSPITAL_STAFF', 'ADMIN'];

// from -> [allowed targets], and which roles may perform that move.
// Based on the Java WorkflowStateMachine, widened only where the current UI needs it:
//  - the AI intake run is triggered from DRAFT / SUBMITTED / RESUBMITTED and lands directly
//    on READY_FOR_REVIEW or ADDITIONAL_INFORMATION_REQUIRED
//  - reviewers decide from READY_FOR_REVIEW / UNDER_REVIEW / RESUBMITTED
const RULES: Array<[Status, Status[], Role[]]> = [
  ['DRAFT', ['SUBMITTED'], STAFF],
  ['DRAFT', ['READY_FOR_REVIEW', 'ADDITIONAL_INFORMATION_REQUIRED'], INTAKE],
  ['SUBMITTED', ['AI_VALIDATION', 'DOCUMENT_VERIFICATION', 'READY_FOR_REVIEW', 'ADDITIONAL_INFORMATION_REQUIRED'], INTAKE],
  ['AI_VALIDATION', ['DOCUMENT_VERIFICATION', 'READY_FOR_REVIEW', 'ADDITIONAL_INFORMATION_REQUIRED'], INTAKE],
  ['DOCUMENT_VERIFICATION', ['READY_FOR_REVIEW', 'ADDITIONAL_INFORMATION_REQUIRED'], INTAKE],
  ['READY_FOR_REVIEW', ['UNDER_REVIEW', 'APPROVED', 'DENIED', 'ADDITIONAL_INFORMATION_REQUIRED'], REVIEW],
  ['UNDER_REVIEW', ['APPROVED', 'DENIED', 'ADDITIONAL_INFORMATION_REQUIRED'], REVIEW],
  ['ADDITIONAL_INFORMATION_REQUIRED', ['RESUBMITTED'], STAFF],
  ['RESUBMITTED', ['AI_VALIDATION', 'DOCUMENT_VERIFICATION', 'READY_FOR_REVIEW', 'ADDITIONAL_INFORMATION_REQUIRED'], INTAKE],
  ['RESUBMITTED', ['UNDER_REVIEW', 'APPROVED', 'DENIED'], REVIEW],
  ['APPROVED', ['SCHEDULED', 'COMPLETED'], STAFF],
  ['SCHEDULED', ['COMPLETED'], STAFF],
  ['DENIED', ['APPEALED'], ['DOCTOR', 'PATIENT', 'ADMIN']],
  ['APPEALED', ['UNDER_REVIEW'], REVIEW]
];

const TRANSITIONS = new Map<string, Role[]>();
for (const [from, targets, roles] of RULES) {
  for (const to of targets) TRANSITIONS.set(`${from}>${to}`, roles);
}

const INTAKE_FROM: Status[] = ['DRAFT', 'SUBMITTED', 'RESUBMITTED', 'AI_VALIDATION', 'DOCUMENT_VERIFICATION'];
const AI_TO: Status[] = ['AI_VALIDATION', 'DOCUMENT_VERIFICATION', 'READY_FOR_REVIEW', 'ADDITIONAL_INFORMATION_REQUIRED'];
const EDITABLE: Status[] = ['DRAFT', 'ADDITIONAL_INFORMATION_REQUIRED'];

// Fields the doctor/staff side may edit, only while the request is DRAFT or waiting on more info.
const CONTENT_FIELDS = [
  'patientId', 'patientName', 'patientMrn', 'patientDob',
  'hospitalId', 'hospitalName', 'insuranceProviderId', 'insuranceProviderName', 'policyNumber',
  'diagnosisCode', 'diagnosisDescription', 'procedureCode', 'procedureName', 'treatmentType',
  'clinicalJustification', 'urgency'
] as const;

const REVIEWER_FIELDS = ['decisionReason', 'additionalInfoRequested', 'assignedReviewerName'] as const;
const URGENCIES = ['ROUTINE', 'URGENT', 'EMERGENCY'];
const VERIFICATION_STATES = ['PENDING', 'VERIFIED', 'FLAGGED', 'REJECTED'];

const ID_RE = /^pa-[A-Za-z0-9_-]{1,64}$/;
const PA_RE = /^PA-\d{4,10}$/;
const DOC_ID_RE = /^doc-[A-Za-z0-9_-]{1,64}$/;

export const AUTHORIZATION_ID_PATTERN = ID_RE;
export const PA_NUMBER_PATTERN = PA_RE;

function fail(status: number, error: string, message: string): PolicyError {
  return { ok: false, status, error, message };
}

function deepEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter(k => a[k] !== undefined);
  const kb = Object.keys(b).filter(k => b[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every(k => deepEqual(a[k], b[k]));
}

function isPlainObject(v: any): boolean {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function actorFrom(user: {
  id: string;
  role: string;
  firstName: string;
  lastName: string;
  email?: string;
  mrn?: string | null;
  organization?: string | null;
}): Actor {
  return {
    id: user.id,
    role: user.role as Role,
    name: `${user.firstName} ${user.lastName}`.trim(),
    email: user.email,
    mrn: user.mrn ?? null,
    organization: user.organization ?? null
  };
}

function normalizeOrg(value: unknown): string {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

// A user belongs to an organization only if what the admin typed equals the record's
// name or id (case and extra spaces ignored). An empty organization matches nothing.
function orgMatches(userOrg: string | null | undefined, ...candidates: unknown[]): boolean {
  const org = normalizeOrg(userOrg);
  if (!org) return false;
  return candidates.some(c => normalizeOrg(c) === org);
}

type RecordRow = { patient_user_id: string | null; patient_email: string | null; doctor_user_id: string | null };

function patientOwns(actor: Actor, row: RecordRow): boolean {
  return Boolean(
    row.patient_user_id === actor.id ||
    (row.patient_email && actor.email && row.patient_email.toLowerCase() === actor.email.toLowerCase())
  );
}

// Who may modify a record.
export function canAccessRecord(actor: Actor, row: RecordRow, data: any): boolean {
  switch (actor.role) {
    case 'ADMIN':
      return true;
    case 'PATIENT':
      return patientOwns(actor, row);
    case 'DOCTOR':
      return row.doctor_user_id === actor.id;
    case 'HOSPITAL_STAFF':
      return orgMatches(actor.organization, data?.hospitalName, data?.hospitalId);
    case 'INSURANCE_REVIEWER':
      return orgMatches(actor.organization, data?.insuranceProviderName, data?.insuranceProviderId);
    default:
      return false;
  }
}

// Who may read a record: same as above, plus doctors can see their hospital's requests.
export function canViewRecord(actor: Actor, row: RecordRow, data: any): boolean {
  if (actor.role === 'DOCTOR') {
    return row.doctor_user_id === actor.id || orgMatches(actor.organization, data?.hospitalName, data?.hospitalId);
  }
  return canAccessRecord(actor, row, data);
}

export function deriveQueueFields(urgency: string, from: Date) {
  const hours = urgency === 'EMERGENCY' ? 6 : urgency === 'URGENT' ? 24 : 48;
  return {
    priority: 'NORMAL',
    priorityScore: 30,
    urgencyScore: urgency === 'EMERGENCY' ? 35 : urgency === 'URGENT' ? 25 : 12,
    waitingTimeScore: 5,
    appointmentProximityScore: 10,
    slaUrgencyScore: 8,
    slaDeadline: new Date(from.getTime() + hours * 3600000).toISOString(),
    slaBreached: false
  };
}

function validContent(key: string, value: any): string | null {
  if (key === 'urgency') return URGENCIES.includes(value) ? null : 'urgency must be ROUTINE, URGENT or EMERGENCY';
  if (typeof value !== 'string') return `${key} must be a string`;
  const max = key === 'clinicalJustification' ? 10000 : 500;
  if (value.length > max) return `${key} is too long`;
  return null;
}

function validDate(value: any): boolean {
  return typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));
}

function mergeDocuments(
  prevDocs: any[],
  bodyDocs: any,
  ctx: { recordId: string; actorName: string; canAdd: boolean; aiRun: boolean; now: Date }
): { ok: true; docs: any[] } | { ok: false; reason: string } {
  if (!Array.isArray(bodyDocs)) return { ok: false, reason: 'documents must be an array' };
  if (bodyDocs.length > 100) return { ok: false, reason: 'too many documents' };

  const prevById = new Map<string, any>(prevDocs.map(d => [d.id, d]));
  const seen = new Set<string>();
  const out: any[] = [];

  for (const doc of bodyDocs) {
    if (!isPlainObject(doc)) return { ok: false, reason: 'invalid document entry' };
    const existing = typeof doc.id === 'string' ? prevById.get(doc.id) : undefined;

    if (existing) {
      if (seen.has(existing.id)) return { ok: false, reason: 'duplicate document id' };
      seen.add(existing.id);
      if (deepEqual(doc, existing)) {
        out.push(existing);
        continue;
      }
      if (!ctx.aiRun) return { ok: false, reason: 'existing documents cannot be modified' };
      const merged = { ...existing };
      if (doc.verificationStatus !== undefined) {
        if (!VERIFICATION_STATES.includes(doc.verificationStatus)) return { ok: false, reason: 'invalid verificationStatus' };
        merged.verificationStatus = doc.verificationStatus;
      }
      if (doc.verificationNotes !== undefined) {
        if (typeof doc.verificationNotes !== 'string' || doc.verificationNotes.length > 500) return { ok: false, reason: 'invalid verificationNotes' };
        merged.verificationNotes = doc.verificationNotes;
      }
      if (doc.extractedData !== undefined) {
        if (!isPlainObject(doc.extractedData) || JSON.stringify(doc.extractedData).length > 5000) return { ok: false, reason: 'invalid extractedData' };
        merged.extractedData = doc.extractedData;
      }
      out.push(merged);
      continue;
    }

    if (!ctx.canAdd) return { ok: false, reason: 'your role cannot upload documents' };
    if (typeof doc.documentType !== 'string' || doc.documentType.length > 60) return { ok: false, reason: 'invalid documentType' };
    if (typeof doc.fileName !== 'string' || !doc.fileName.trim() || doc.fileName.length > 255) return { ok: false, reason: 'invalid fileName' };
    const size = Number(doc.fileSizeBytes);
    if (!Number.isFinite(size) || size < 0 || size > 50 * 1024 * 1024) return { ok: false, reason: 'invalid fileSizeBytes' };

    let id = typeof doc.id === 'string' && DOC_ID_RE.test(doc.id) ? doc.id : `doc-${crypto.randomUUID()}`;
    if (seen.has(id) || prevById.has(id)) id = `doc-${crypto.randomUUID()}`;
    seen.add(id);

    out.push({
      id,
      authorizationId: ctx.recordId,
      uploadedBy: ctx.actorName,
      documentType: doc.documentType,
      fileName: doc.fileName.trim(),
      fileSizeBytes: size,
      uploadTimestamp: ctx.now.toISOString(),
      verificationStatus: 'PENDING'
    });
  }

  for (const id of prevById.keys()) {
    if (!seen.has(id)) return { ok: false, reason: 'documents cannot be removed' };
  }
  return { ok: true, docs: out };
}

function historyReason(body: any, nextStatus: string): string | undefined {
  const list = Array.isArray(body?.statusHistory) ? body.statusHistory : [];
  const last = list[list.length - 1];
  if (last && last.newStatus === nextStatus && typeof last.reason === 'string' && last.reason.trim()) {
    return last.reason.trim().slice(0, 500);
  }
  return undefined;
}

export function evaluateCreate(
  payload: any,
  actor: Actor,
  ids: { id: string; paNumber: string },
  now: Date
): { ok: true; record: any } | PolicyError {
  if (!isPlainObject(payload)) return fail(400, 'Bad Request', 'Request body must be a JSON object.');
  if (!STAFF.includes(actor.role)) return fail(403, 'Forbidden', 'Your role cannot create authorization requests.');

  const status: Status = payload.status === undefined ? 'DRAFT' : payload.status;
  if (status !== 'DRAFT' && status !== 'SUBMITTED') {
    return fail(403, 'Forbidden', 'New authorization requests must start as DRAFT or SUBMITTED.');
  }

  const record: any = {};
  for (const key of CONTENT_FIELDS) {
    if (payload[key] === undefined) continue;
    const err = validContent(key, payload[key]);
    if (err) return fail(400, 'Bad Request', err);
    record[key] = payload[key];
  }
  for (const key of ['patientName', 'diagnosisCode', 'procedureCode'] as const) {
    if (typeof record[key] !== 'string' || !record[key].trim()) {
      return fail(400, 'Bad Request', `${key} is required.`);
    }
  }
  record.urgency = record.urgency ?? 'ROUTINE';

  if (payload.appointmentDate !== undefined && payload.appointmentDate !== null) {
    if (!validDate(payload.appointmentDate)) return fail(400, 'Bad Request', 'appointmentDate is not a valid date.');
    record.appointmentDate = payload.appointmentDate;
  }

  const docs = mergeDocuments([], payload.documents ?? [], {
    recordId: ids.id, actorName: actor.name, canAdd: true, aiRun: false, now
  });
  if ('reason' in docs) return fail(403, 'Forbidden', docs.reason);

  return {
    ok: true,
    record: {
      ...record,
      id: ids.id,
      paNumber: ids.paNumber,
      doctorId: actor.id,
      doctorName: actor.name,
      status,
      requestedDate: now.toISOString(),
      ...deriveQueueFields(record.urgency, now),
      documents: docs.docs,
      statusHistory: [{
        id: `sh-${crypto.randomUUID()}`,
        newStatus: status,
        changedBy: actor.name,
        timestamp: now.toISOString()
      }]
    }
  };
}

export function evaluateUpdate(
  prev: any,
  body: any,
  actor: Actor,
  now: Date
): { ok: true; updated: any; changed: boolean; statusChange: { from: Status; to: Status } | null; fields: string[] } | PolicyError {
  if (!isPlainObject(body)) return fail(400, 'Bad Request', 'Request body must be a JSON object.');

  const prevStatus = prev.status as Status;
  const nextStatus: Status = body.status === undefined ? prevStatus : body.status;
  if (!STATUSES.includes(nextStatus)) return fail(400, 'Bad Request', 'Unknown status.');

  if (nextStatus !== prevStatus) {
    const roles = TRANSITIONS.get(`${prevStatus}>${nextStatus}`);
    if (!roles) return fail(409, 'Conflict', `Invalid status transition: ${prevStatus} -> ${nextStatus}.`);
    if (!roles.includes(actor.role)) {
      return fail(403, 'Forbidden', `${actor.role} cannot move a request from ${prevStatus} to ${nextStatus}.`);
    }
  }

  const aiRun =
    nextStatus !== prevStatus &&
    INTAKE_FROM.includes(prevStatus) &&
    AI_TO.includes(nextStatus) &&
    INTAKE.includes(actor.role);
  const editable = EDITABLE.includes(prevStatus);
  const forbidden: string[] = [];
  const fields: string[] = [];
  const updated: any = { ...prev };

  for (const key of CONTENT_FIELDS) {
    if (body[key] === undefined || deepEqual(body[key], prev[key])) continue;
    let allowed = STAFF.includes(actor.role) && editable;
    if (
      key === 'clinicalJustification' &&
      prevStatus === 'DENIED' && nextStatus === 'APPEALED' &&
      ['DOCTOR', 'PATIENT', 'ADMIN'].includes(actor.role) &&
      typeof body[key] === 'string' && body[key].startsWith(String(prev[key] ?? ''))
    ) {
      allowed = true;
    }
    if (!allowed) { forbidden.push(key); continue; }
    const err = validContent(key, body[key]);
    if (err) return fail(400, 'Bad Request', err);
    updated[key] = body[key];
    fields.push(key);
  }

  if (body.appointmentDate !== undefined && !deepEqual(body.appointmentDate, prev.appointmentDate)) {
    const allowed = STAFF.includes(actor.role) && (editable || prevStatus === 'APPROVED' || prevStatus === 'SCHEDULED');
    if (!allowed) forbidden.push('appointmentDate');
    else if (!validDate(body.appointmentDate)) return fail(400, 'Bad Request', 'appointmentDate is not a valid date.');
    else { updated.appointmentDate = body.appointmentDate; fields.push('appointmentDate'); }
  }

  for (const key of REVIEWER_FIELDS) {
    if (body[key] === undefined || deepEqual(body[key], prev[key])) continue;
    if (!REVIEW.includes(actor.role)) { forbidden.push(key); continue; }
    if (typeof body[key] !== 'string' || body[key].length > 2000) return fail(400, 'Bad Request', `${key} is invalid.`);
    updated[key] = body[key];
    fields.push(key);
  }

  if (body.aiSummary !== undefined && !deepEqual(body.aiSummary, prev.aiSummary)) {
    if (!aiRun) forbidden.push('aiSummary');
    else if (!isPlainObject(body.aiSummary) || JSON.stringify(body.aiSummary).length > 20000) {
      return fail(400, 'Bad Request', 'aiSummary is invalid.');
    } else { updated.aiSummary = body.aiSummary; fields.push('aiSummary'); }
  }

  if (body.documents !== undefined && !deepEqual(body.documents, prev.documents)) {
    const merged = mergeDocuments(prev.documents || [], body.documents, {
      recordId: prev.id,
      actorName: actor.name,
      canAdd: DOC_UPLOADERS.includes(actor.role),
      aiRun,
      now
    });
    if ('reason' in merged) return fail(403, 'Forbidden', `documents: ${merged.reason}`);
    updated.documents = merged.docs;
    fields.push('documents');
  }

  if (forbidden.length > 0) {
    return fail(403, 'Forbidden', `${actor.role} is not allowed to modify: ${forbidden.join(', ')}.`);
  }

  if (updated.urgency !== prev.urgency) {
    const base = Number.isNaN(Date.parse(prev.requestedDate)) ? now : new Date(prev.requestedDate);
    Object.assign(updated, deriveQueueFields(updated.urgency, base));
  }

  let statusChange: { from: Status; to: Status } | null = null;
  if (nextStatus !== prevStatus) {
    statusChange = { from: prevStatus, to: nextStatus };
    updated.status = nextStatus;
    const reason = historyReason(body, nextStatus);
    updated.statusHistory = [
      ...(Array.isArray(prev.statusHistory) ? prev.statusHistory : []),
      {
        id: `sh-${crypto.randomUUID()}`,
        oldStatus: prevStatus,
        newStatus: nextStatus,
        changedBy: actor.name,
        ...(reason ? { reason } : {}),
        timestamp: now.toISOString()
      }
    ];
  }

  const changed = statusChange !== null || fields.length > 0;
  return { ok: true, updated, changed, statusChange, fields };
}
