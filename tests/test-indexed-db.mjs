import assert from "node:assert/strict";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";
import test from "node:test";

import {
  createLocalStore,
  GenerationSourceMissingError,
  WorkspaceBackupValidationError,
} from "../artifacts/resume-tailoring/src/lib/indexed-db.ts";
import { createExportFile } from "../artifacts/resume-tailoring/src/lib/export.ts";
import { importResumeFile } from "../artifacts/resume-tailoring/src/lib/resume-import.ts";
import {
  docxFixture,
  repeatedBlankLinkFreePdf,
} from "../artifacts/resume-tailoring/src/lib/resume-import.fixtures.ts";
import {
  richDocumentToBlocks,
  richDocumentToEditorHtml,
} from "../artifacts/resume-tailoring/src/lib/rich-document.ts";
import { ResumePasteInputSchema } from "../lib/api-zod/src/domain.ts";

function clone(value) {
  return value === undefined ? value : structuredClone(value);
}

class FakeRequest {
  constructor(transaction, operation) {
    this.result = undefined;
    this.error = null;
    this.onsuccess = null;
    this.onerror = null;
    transaction.enqueue(this, operation);
  }
}

class FakeTransaction {
  constructor(database) {
    this.database = database;
    this.pending = 0;
    this.oncomplete = null;
    this.onerror = null;
    this.onabort = null;
  }

  enqueue(request, operation) {
    this.pending += 1;
    queueMicrotask(() => {
      try {
        request.result = operation();
        request.onsuccess?.({ target: request });
      } catch (error) {
        request.error = error;
        request.onerror?.({ target: request });
        this.onerror?.({ target: this });
      } finally {
        this.pending -= 1;
        if (this.pending === 0) {
          queueMicrotask(() => this.oncomplete?.({ target: this }));
        }
      }
    });
  }

  objectStore(name) {
    return new FakeObjectStore(this, this.database.stores.get(name));
  }
}

class FakeObjectStore {
  constructor(transaction, store) {
    this.transaction = transaction;
    this.store = store;
  }

  get indexNames() {
    return {
      contains: (name) => this.store.indexes.has(name),
    };
  }

  createIndex(name, keyPath) {
    this.store.indexes.set(name, keyPath);
    return this.index(name);
  }

  index(name) {
    const keyPath = this.store.indexes.get(name);
    if (!keyPath) throw new Error(`Unknown index ${name}`);
    return {
      getAll: (value) =>
        new FakeRequest(this.transaction, () =>
          [...this.store.records.values()]
            .filter((record) => record[keyPath] === value)
            .map(clone),
        ),
    };
  }

  get(key) {
    return new FakeRequest(this.transaction, () =>
      clone(this.store.records.get(key)),
    );
  }

  getAll() {
    return new FakeRequest(this.transaction, () =>
      [...this.store.records.values()].map(clone),
    );
  }

  put(value) {
    return new FakeRequest(this.transaction, () => {
      this.store.records.set(value.id, clone(value));
      return value.id;
    });
  }

  delete(key) {
    return new FakeRequest(this.transaction, () => {
      this.store.records.delete(key);
      return undefined;
    });
  }

  clear() {
    return new FakeRequest(this.transaction, () => {
      this.store.records.clear();
      return undefined;
    });
  }
}

class FakeDatabase {
  constructor() {
    this.stores = new Map();
    this.objectStoreNames = {
      contains: (name) => this.stores.has(name),
    };
  }

  createObjectStore(name) {
    const store = {
      records: new Map(),
      indexes: new Map(),
    };
    this.stores.set(name, store);
    return new FakeObjectStore(new FakeTransaction(this), store);
  }

  transaction(names) {
    const transaction = new FakeTransaction(this);
    for (const name of Array.isArray(names) ? names : [names]) {
      if (!this.stores.has(name)) throw new Error(`Unknown store ${name}`);
    }
    return transaction;
  }
}

class FakeIndexedDB {
  constructor() {
    this.databases = new Map();
  }

  open(name) {
    const request = {
      result: undefined,
      error: null,
      transaction: null,
      onupgradeneeded: null,
      onsuccess: null,
      onerror: null,
      onblocked: null,
    };

    queueMicrotask(() => {
      try {
        let database = this.databases.get(name);
        if (!database) {
          database = new FakeDatabase();
          this.databases.set(name, database);
          request.result = database;
          request.transaction = {
            objectStore: (storeName) =>
              new FakeObjectStore(
                new FakeTransaction(database),
                database.stores.get(storeName),
              ),
          };
          request.onupgradeneeded?.({ target: request });
        }
        request.result = database;
        request.onsuccess?.({ target: request });
      } catch (error) {
        request.error = error;
        request.onerror?.({ target: request });
      }
    });

    return request;
  }
}

const parsedResult = {
  requiredKeywords: ["TypeScript"],
  preferredKeywords: ["React"],
  industry: "Technology",
  seniorityLevel: "Senior",
};

function makeStore() {
  let id = 0;
  let time = 0;
  return createLocalStore({
    indexedDB: new FakeIndexedDB(),
    databaseName: `test-${++makeStore.databaseNumber}`,
    idFactory: () => `record-${++id}`,
    now: () => `2026-09-05T12:00:0${++time}.000Z`,
  });
}
makeStore.databaseNumber = 0;

test("exports and restores the local workspace without provider credentials", async () => {
  const source = makeStore();
  const profile = await source.createProfile({
    name: "Backup Persona",
    skills: ["TypeScript"],
    workHistory: [],
    achievements: [],
    education: [],
  });
  const resume = await source.createResume({
    profileId: profile.id,
    rawText: "Backup resume",
    source: "paste",
  });
  const jobDescription = await source.createJobDescription({
    label: "Backup role",
    jdText: "A role used for backup verification",
    parsedResult,
  });
  const generation = await source.createGeneration({
    profileId: profile.id,
    jdId: jobDescription.id,
    type: "resume",
    content: "Generated resume backup",
  });
  const savedGeneration = await source.updateGeneration(generation.id, {
    atsReport: {
      matchScore: 91,
      missingCritical: [],
      missingPreferred: ["React"],
      inferredIndustryGaps: [],
    },
  });
  await source.saveWorkspaceDraft({
    profileId: profile.id,
    resumeId: resume.id,
    jdId: jobDescription.id,
    resumeText: resume.rawText,
    jobDescriptionText: jobDescription.jdText,
  });

  const backup = await source.exportWorkspaceBackup();
  assert.equal(backup.format, "draftline-workspace-backup");
  assert.equal(backup.version, 1);
  assert.deepEqual(backup.generations, [savedGeneration]);
  assert.doesNotMatch(JSON.stringify(backup), /apiKey|ciphertext|providerCredentials/i);

  const target = makeStore();
  await target.importWorkspaceBackup(backup);
  assert.deepEqual(await target.listProfiles(), [profile]);
  assert.deepEqual(await target.listResumes(), [resume]);
  assert.deepEqual(await target.listJobDescriptions(), [jobDescription]);
  assert.deepEqual(await target.listGenerations(), [savedGeneration]);
  assert.deepEqual(await target.getWorkspaceDraft(), await source.getWorkspaceDraft());
});

test("rejects an invalid backup before replacing local records", async () => {
  const store = makeStore();
  const profile = await store.createProfile({
    name: "Keep Me",
    skills: [],
    workHistory: [],
    achievements: [],
    education: [],
  });
  const invalidBackup = {
    format: "draftline-workspace-backup",
    version: 1,
    exportedAt: "2026-09-05T12:00:00.000Z",
    profiles: [],
    resumes: [],
    jobDescriptions: [],
    generations: [
      {
        id: "generation-1",
        profileId: "missing-profile",
        jdId: "missing-job",
        type: "resume",
        content: "Should never be imported",
        createdAt: "2026-09-05T12:00:00.000Z",
      },
    ],
  };

  await assert.rejects(
    () => store.importWorkspaceBackup(invalidBackup),
    WorkspaceBackupValidationError,
  );
  assert.deepEqual(await store.listProfiles(), [profile]);
});

test("normalizes pasted resumes, replaces the linked record, and clears it", async () => {
  const store = makeStore();
  const profile = await store.createProfile({
    name: "Paste Test Profile",
    skills: [],
    workHistory: [],
    achievements: [],
    education: [],
  });
  const firstPaste = ResumePasteInputSchema.parse({
    profileId: profile.id,
    rawText: "  Alex Candidate\r\n\r\nEngineer  ",
  });
  const resume = await store.createResume({
    ...firstPaste,
    source: "paste",
  });
  await store.saveWorkspaceDraft({
    profileId: profile.id,
    resumeId: resume.id,
    resumeText: resume.rawText,
  });

  assert.equal(resume.rawText, "Alex Candidate\n\nEngineer");
  assert.deepEqual(await store.listResumes(profile.id), [resume]);

  const replacement = ResumePasteInputSchema.parse({
    profileId: profile.id,
    rawText: "  Alex Candidate\r\nPrincipal Engineer  ",
  });
  const replaced = await store.updateResume(resume.id, {
    ...replacement,
    source: "paste",
  });
  await store.saveWorkspaceDraft({
    profileId: profile.id,
    resumeId: replaced.id,
    resumeText: replaced.rawText,
  });

  assert.equal(replaced.id, resume.id);
  assert.equal(replaced.rawText, "Alex Candidate\nPrincipal Engineer");
  assert.deepEqual(await store.listResumes(profile.id), [replaced]);

  await store.deleteResume(replaced.id);
  await store.saveWorkspaceDraft({
    profileId: profile.id,
    resumeId: null,
    resumeText: "",
  });
  assert.equal(await store.getResume(replaced.id), undefined);
  assert.deepEqual(await store.getWorkspaceDraft(), {
    id: "active",
    profileId: profile.id,
    resumeText: "",
    jobDescriptionText: "",
    updatedAt: "2026-09-05T12:00:05.000Z",
  });
});

test("supports unassigned resumes and later Persona association", async () => {
  const store = makeStore();
  const parsed = ResumePasteInputSchema.parse({
    rawText: "Unassigned candidate\nProduct Designer",
  });
  const resume = await store.createResume({
    ...parsed,
    source: "paste",
  });
  assert.equal(resume.profileId, undefined);
  assert.deepEqual(await store.listResumes(), [resume]);

  const profile = await store.createProfile({
    name: "Later Persona",
    skills: [],
    workHistory: [],
    achievements: [],
    education: [],
  });
  const assigned = await store.updateResume(resume.id, {
    profileId: profile.id,
  });
  assert.equal(assigned.profileId, profile.id);
  assert.deepEqual(await store.listResumes(profile.id), [assigned]);

  const unassignedAgain = await store.updateResume(resume.id, {
    profileId: null,
  });
  assert.equal(unassignedAgain.profileId, undefined);
  assert.deepEqual(await store.listResumes(), [unassignedAgain]);
});

test("trims optional source labels and preserves unlabeled legacy records", async () => {
  const store = makeStore();
  const profile = await store.createProfile({
    name: "Label Test Persona",
    skills: [],
    workHistory: [],
    achievements: [],
    education: [],
  });
  const resume = await store.createResume({
    profileId: profile.id,
    label: "  Product design master  ",
    rawText: "Candidate resume",
    source: "paste",
  });
  const job = await store.createJobDescription({
    label: "  Senior product role  ",
    jdText: "A product role",
    parsedResult,
  });
  assert.equal(resume.label, "Product design master");
  assert.equal(job.label, "Senior product role");

  const unlabeledResume = await store.createResume({
    rawText: "Older resume",
    source: "upload",
  });
  const unlabeledJob = await store.createJobDescription({
    label: "   ",
    jdText: "Older role",
    parsedResult,
  });
  assert.equal(unlabeledResume.label, undefined);
  assert.equal(unlabeledJob.label, undefined);

  const clearedResume = await store.updateResume(resume.id, { label: "  " });
  const clearedJob = await store.updateJobDescription(job.id, { label: "  " });
  assert.equal(clearedResume.label, undefined);
  assert.equal(clearedJob.label, undefined);
  assert.equal((await store.getResume(unlabeledResume.id)).rawText, "Older resume");
  assert.equal((await store.getJobDescription(unlabeledJob.id)).jdText, "Older role");
});

test("preserves an unassigned resume through Persona deletion and reassignment", async () => {
  const store = makeStore();
  const deletedProfile = await store.createProfile({
    name: "Temporary Persona",
    skills: [],
    workHistory: [],
    achievements: [],
    education: [],
  });
  const replacementProfile = await store.createProfile({
    name: "Replacement Persona",
    skills: [],
    workHistory: [],
    achievements: [],
    education: [],
  });
  const resume = await store.createResume({
    rawText: "Unassigned candidate\nProduct Designer",
    source: "upload",
  });

  await store.deleteProfile(deletedProfile.id);

  assert.deepEqual(await store.getResume(resume.id), resume);
  assert.deepEqual(await store.listResumes(), [resume]);

  const reassigned = await store.updateResume(resume.id, {
    profileId: replacementProfile.id,
  });
  assert.equal(reassigned.profileId, replacementProfile.id);
  assert.equal(reassigned.rawText, resume.rawText);
  assert.equal(reassigned.source, resume.source);
  assert.deepEqual(await store.listResumes(replacementProfile.id), [reassigned]);
});

test("persists and updates related profiles, resumes, JDs, and generations", async () => {
  const store = makeStore();
  const profile = await store.createProfile({
    name: "Alex Candidate",
    skills: ["TypeScript"],
    workHistory: [],
    achievements: [],
    education: [],
  });
  const resume = await store.createResume({
    profileId: profile.id,
    rawText: "A resume draft",
    source: "paste",
  });
  const jd = await store.createJobDescription({
    jdText: "A job description",
    parsedResult,
  });
  const generation = await store.createGeneration({
    profileId: profile.id,
    jdId: jd.id,
    type: "coverLetter",
    content: "A tailored cover letter",
  });

  assert.equal(resume.profileId, profile.id);
  assert.equal(generation.profileId, profile.id);
  assert.equal(generation.jdId, jd.id);
  assert.deepEqual(await store.listResumes(profile.id), [resume]);
  assert.deepEqual(await store.listGenerations({ profileId: profile.id }), [
    generation,
  ]);

  const updatedProfile = await store.updateProfile(profile.id, {
    name: "Alex Updated",
  });
  const updatedResume = await store.updateResume(resume.id, {
    rawText: "An updated resume draft",
  });
  const updatedJd = await store.updateJobDescription(jd.id, {
    jdText: "An updated job description",
  });
  const updatedGeneration = await store.updateGeneration(generation.id, {
    content: "An updated cover letter",
  });

  assert.equal(updatedProfile.id, profile.id);
  assert.equal(updatedProfile.createdAt, profile.createdAt);
  assert.notEqual(updatedProfile.updatedAt, profile.updatedAt);
  assert.equal(updatedResume.createdAt, resume.createdAt);
  assert.equal(updatedJd.createdAt, jd.createdAt);
  assert.equal(updatedGeneration.profileId, profile.id);
  assert.equal(updatedGeneration.jdId, jd.id);
  assert.equal(
    (await store.getResume(resume.id)).rawText,
    "An updated resume draft",
  );
  assert.equal(
    (await store.getJobDescription(jd.id)).jdText,
    "An updated job description",
  );

  await store.deleteResume(resume.id);
  await store.deleteGeneration(generation.id);
  assert.equal(await store.getResume(resume.id), undefined);
  assert.equal(await store.getGeneration(generation.id), undefined);
});

test("persists and restores generations without a Persona", async () => {
  const store = makeStore();
  const job = await store.createJobDescription({
    jdText: "A saved role without a Persona",
    parsedResult,
  });
  const generation = await store.createGeneration({
    jdId: job.id,
    type: "resume",
    content: "A generated resume without a Persona",
  });

  assert.equal(generation.profileId, undefined);
  assert.deepEqual(await store.listGenerations({ jdId: job.id }), [generation]);
  assert.deepEqual(
    (await store.getWorkspaceSnapshot()).generations,
    [],
    "the workspace snapshot should not include a generation until its draft points at the job",
  );

  await store.deleteGeneration(generation.id);
  const restored = await store.restoreGeneration(generation);

  assert.equal(restored.profileId, undefined);
  assert.deepEqual(await store.listGenerations({ jdId: job.id }), [restored]);
});

test("rejects stale library edits instead of replacing a newer tab record", async () => {
  const indexedDB = new FakeIndexedDB();
  const options = {
    indexedDB,
    databaseName: "shared-library-conflict",
    idFactory: (() => {
      let id = 0;
      return () => `shared-record-${++id}`;
    })(),
    now: (() => {
      let time = 0;
      return () => `2026-09-05T12:10:0${++time}.000Z`;
    })(),
  };
  const firstTab = createLocalStore(options);
  const secondTab = createLocalStore(options);
  const profile = await firstTab.createProfile({
    name: "Shared profile",
    skills: [],
    workHistory: [],
    achievements: [],
    education: [],
  });
  const staleProfile = await secondTab.getProfile(profile.id);

  const newerProfile = await firstTab.updateProfile(profile.id, {
    name: "Newer profile",
  });

  await assert.rejects(
    secondTab.updateProfile(
      profile.id,
      { name: "Stale tab profile" },
      { expectedRecord: staleProfile },
    ),
    (error) => {
      assert.equal(error.name, "LibraryRecordConflictError");
      assert.equal(error.currentRecord.name, "Newer profile");
      return true;
    },
  );
  assert.deepEqual(await firstTab.getProfile(profile.id), newerProfile);
});

test("notifies another tab when a library record changes", async () => {
  const indexedDB = new FakeIndexedDB();
  const channels = new Map();
  const previousWindow = globalThis.window;
  const previousBroadcastChannel = globalThis.BroadcastChannel;

  class TestBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      const peers = channels.get(name) ?? new Set();
      peers.add(this);
      channels.set(name, peers);
    }

    postMessage(data) {
      for (const peer of channels.get(this.name) ?? []) {
        if (peer === this) continue;
        queueMicrotask(() => peer.onmessage?.({ data: clone(data) }));
      }
    }

    close() {
      channels.get(this.name)?.delete(this);
    }
  }

  globalThis.BroadcastChannel = TestBroadcastChannel;
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
  };

  try {
    const options = {
      indexedDB,
      databaseName: "shared-library-notifications",
      idFactory: (() => {
        let id = 0;
        return () => `notification-record-${++id}`;
      })(),
      now: () => "2026-09-05T12:20:00.000Z",
    };
    const firstTab = createLocalStore(options);
    const secondTab = createLocalStore(options);
    const change = new Promise((resolve) => {
      const unsubscribe = firstTab.subscribeToLibrary((nextChange) => {
        unsubscribe();
        resolve(nextChange);
      });
    });

    const profile = await secondTab.createProfile({
      name: "Cross-tab profile",
      skills: [],
      workHistory: [],
      achievements: [],
      education: [],
    });
    assert.deepEqual(await change, {
      type: "library-record-changed",
      recordType: "profile",
      operation: "created",
      id: profile.id,
      record: profile,
    });
  } finally {
    globalThis.window = previousWindow;
    globalThis.BroadcastChannel = previousBroadcastChannel;
  }
});

test("notifies another tab about every cascaded library deletion", async () => {
  const indexedDB = new FakeIndexedDB();
  const channels = new Map();
  const previousWindow = globalThis.window;
  const previousBroadcastChannel = globalThis.BroadcastChannel;

  class TestBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      const peers = channels.get(name) ?? new Set();
      peers.add(this);
      channels.set(name, peers);
    }

    postMessage(data) {
      for (const peer of channels.get(this.name) ?? []) {
        if (peer === this) continue;
        queueMicrotask(() => peer.onmessage?.({ data: clone(data) }));
      }
    }

    close() {
      channels.get(this.name)?.delete(this);
    }
  }

  globalThis.BroadcastChannel = TestBroadcastChannel;
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
  };

  try {
    const options = {
      indexedDB,
      databaseName: "shared-library-cascades",
      idFactory: (() => {
        let id = 0;
        return () => `cascade-record-${++id}`;
      })(),
      now: () => "2026-09-05T12:25:00.000Z",
    };
    const firstTab = createLocalStore(options);
    const secondTab = createLocalStore(options);
    const changes = [];
    const unsubscribe = firstTab.subscribeToLibrary((change) => {
      changes.push(change);
    });

    const profile = await secondTab.createProfile({
      name: "Cascade profile",
      skills: [],
      workHistory: [],
      achievements: [],
      education: [],
    });
    const resume = await secondTab.createResume({
      profileId: profile.id,
      rawText: "Cascade resume",
      source: "paste",
    });
    const profileJob = await secondTab.createJobDescription({
      jdText: "Cascade profile job",
      parsedResult,
    });
    const profileGeneration = await secondTab.createGeneration({
      profileId: profile.id,
      jdId: profileJob.id,
      type: "resume",
      content: "Cascade profile result",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    changes.length = 0;

    await secondTab.deleteProfile(profile.id);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(
      changes.map(({ recordType, operation, id }) => ({
        recordType,
        operation,
        id,
      })),
      [
        { recordType: "profile", operation: "deleted", id: profile.id },
        { recordType: "resume", operation: "deleted", id: resume.id },
        {
          recordType: "generation",
          operation: "deleted",
          id: profileGeneration.id,
        },
      ],
    );
    assert.equal((await firstTab.listProfiles()).length, 0);
    assert.equal((await firstTab.listResumes()).length, 0);
    assert.equal((await firstTab.listGenerations()).length, 0);

    const remainingProfile = await secondTab.createProfile({
      name: "Remaining profile",
      skills: [],
      workHistory: [],
      achievements: [],
      education: [],
    });
    const job = await secondTab.createJobDescription({
      jdText: "Cascade job",
      parsedResult,
    });
    const generation = await secondTab.createGeneration({
      profileId: remainingProfile.id,
      jdId: job.id,
      type: "coverLetter",
      content: "Cascade job result",
    });
    const unrelatedJob = await secondTab.createJobDescription({
      jdText: "Unrelated job",
      parsedResult,
    });
    const unrelatedGeneration = await secondTab.createGeneration({
      profileId: remainingProfile.id,
      jdId: unrelatedJob.id,
      type: "resume",
      content: "Unrelated result",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    changes.length = 0;

    await secondTab.deleteJobDescription(job.id);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(
      changes.map(({ recordType, operation, id }) => ({
        recordType,
        operation,
        id,
      })),
      [
        { recordType: "jobDescription", operation: "deleted", id: job.id },
        { recordType: "generation", operation: "deleted", id: generation.id },
      ],
    );
    assert.equal(await firstTab.getJobDescription(job.id), undefined);
    assert.equal(await firstTab.getGeneration(generation.id), undefined);
    assert.ok(await firstTab.getJobDescription(unrelatedJob.id));
    assert.deepEqual(await firstTab.listGenerations(), [unrelatedGeneration]);
    unsubscribe();
  } finally {
    globalThis.window = previousWindow;
    globalThis.BroadcastChannel = previousBroadcastChannel;
  }
});

test("deleting a generation does not change the active workspace draft", async () => {
  const store = makeStore();
  const profile = await store.createProfile({
    name: "Generation Delete Profile",
    skills: [],
    workHistory: [],
    achievements: [],
    education: [],
  });
  const job = await store.createJobDescription({
    jdText: "A saved role",
    parsedResult,
  });
  const generation = await store.createGeneration({
    profileId: profile.id,
    jdId: job.id,
    type: "resume",
    content: "A generated resume",
  });
  const draft = await store.saveWorkspaceDraft({
    profileId: profile.id,
    resumeId: null,
    jdId: job.id,
    resumeText: generation.content,
    jobDescriptionText: job.jdText,
  });

  await store.deleteGeneration(generation.id);

  assert.equal(await store.getGeneration(generation.id), undefined);
  const { revision: _revision, ...draftValues } = draft;
  assert.deepEqual(await store.getWorkspaceDraft(), draftValues);
});

test("does not restore a deleted generation after either source is removed", async () => {
  const store = makeStore();
  const profile = await store.createProfile({
    name: "Undo Profile",
    skills: [],
    workHistory: [],
    achievements: [],
    education: [],
  });
  const unrelatedProfile = await store.createProfile({
    name: "Unrelated Profile",
    skills: [],
    workHistory: [],
    achievements: [],
    education: [],
  });
  const job = await store.createJobDescription({
    jdText: "The role whose result is being undone",
    parsedResult,
  });
  const unrelatedJob = await store.createJobDescription({
    jdText: "An unrelated saved role",
    parsedResult,
  });
  const generation = await store.createGeneration({
    profileId: profile.id,
    jdId: job.id,
    type: "resume",
    content: "Pending undo result",
  });
  const unrelatedGeneration = await store.createGeneration({
    profileId: unrelatedProfile.id,
    jdId: unrelatedJob.id,
    type: "coverLetter",
    content: "Unrelated saved result",
  });
  const draft = await store.saveWorkspaceDraft({
    profileId: profile.id,
    jdId: job.id,
    resumeText: "Active workspace text",
    jobDescriptionText: job.jdText,
  });

  await store.deleteGeneration(generation.id);
  await store.deleteProfile(profile.id);
  await store.deleteJobDescription(job.id);

  await assert.rejects(
    () => store.restoreGeneration(generation),
    (error) => {
      assert.ok(error instanceof GenerationSourceMissingError);
      assert.deepEqual(error.missingSources, ["profile", "jobDescription"]);
      assert.match(error.message, /profile and job description/);
      return true;
    },
  );
  assert.equal(await store.getGeneration(generation.id), undefined);
  assert.deepEqual(await store.listGenerations(), [unrelatedGeneration]);
  assert.equal(await store.getProfile(unrelatedProfile.id) !== undefined, true);
  assert.equal(await store.getJobDescription(unrelatedJob.id) !== undefined, true);
  const { revision: _revision, ...draftValues } = draft;
  assert.deepEqual(await store.getWorkspaceDraft(), draftValues);
});

test("restores data through a new store instance and cascades parent deletes", async () => {
  const indexedDB = new FakeIndexedDB();
  const options = {
    indexedDB,
    databaseName: "reopen-test",
    idFactory: (() => {
      let id = 0;
      return () => `record-${++id}`;
    })(),
  };
  const firstStore = createLocalStore(options);
  const profile = await firstStore.createProfile({
    name: "Persistent Profile",
    skills: [],
    workHistory: [],
    achievements: [],
    education: [],
  });
  const jd = await firstStore.createJobDescription({
    jdText: "Persistent JD",
    parsedResult,
  });
  const resume = await firstStore.createResume({
    profileId: profile.id,
    rawText: "Persistent resume",
    source: "paste",
  });
  const generation = await firstStore.createGeneration({
    profileId: profile.id,
    jdId: jd.id,
    type: "resume",
    content: "Persistent generated resume",
  });

  const reopenedStore = createLocalStore(options);
  assert.deepEqual(await reopenedStore.getProfile(profile.id), profile);
  assert.deepEqual(await reopenedStore.getResume(resume.id), resume);
  assert.deepEqual(
    await reopenedStore.getGeneration(generation.id),
    generation,
  );

  await reopenedStore.deleteJobDescription(jd.id);
  assert.equal(await reopenedStore.getJobDescription(jd.id), undefined);
  assert.equal(await reopenedStore.getGeneration(generation.id), undefined);

  const secondJd = await reopenedStore.createJobDescription({
    jdText: "Another JD",
    parsedResult,
  });
  const secondGeneration = await reopenedStore.createGeneration({
    profileId: profile.id,
    jdId: secondJd.id,
    type: "resume",
    content: "Another generated resume",
  });
  await reopenedStore.deleteProfile(profile.id);
  assert.equal(await reopenedStore.getProfile(profile.id), undefined);
  assert.equal(await reopenedStore.getResume(resume.id), undefined);
  assert.equal(
    await reopenedStore.getGeneration(secondGeneration.id),
    undefined,
  );
});

test("preserves blank-line boundaries through workspace reload and DOCX export", async () => {
  const sourceFile = docxFixture(
    [
      "<w:p><w:r><w:t>First authored section</w:t></w:r></w:p>",
      "<w:p/>",
      "<w:p><w:r><w:t></w:t></w:r></w:p>",
      "<w:p><w:r><w:t>Second authored section</w:t></w:r></w:p>",
    ].join(""),
  );
  const imported = await importResumeFile({
    name: "blank-line-resume.docx",
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    size: sourceFile.byteLength,
    arrayBuffer: async () => sourceFile.buffer,
  });
  const importedRichText = imported.richText;
  assert.ok(importedRichText);

  const importedEditorHtml = richDocumentToEditorHtml(importedRichText, {
    splitParagraphBreaks: true,
  });
  assert.equal(
    importedEditorHtml,
    "<p>First authored section</p><p></p><p></p><p>Second authored section</p>",
  );

  const indexedDB = new FakeIndexedDB();
  let nextId = 0;
  const storeOptions = {
    indexedDB,
    databaseName: "blank-line-reload-test",
    idFactory: () => `record-${++nextId}`,
  };
  const store = createLocalStore(storeOptions);
  const resume = await store.createResume({
    rawText: imported.rawText,
    richText: importedRichText,
    source: imported.source,
  });
  await store.saveWorkspaceDraft({
    resumeId: resume.id,
    resumeText: imported.rawText,
    resumeRichText: importedRichText,
  });

  const reopenedStore = createLocalStore(storeOptions);
  const reloadedResume = await reopenedStore.getResume(resume.id);
  const reloadedDraft = await reopenedStore.getWorkspaceDraft();
  assert.equal(reloadedResume?.richText, importedRichText);
  assert.equal(reloadedDraft?.resumeRichText, importedRichText);
  assert.equal(
    richDocumentToEditorHtml(reloadedDraft?.resumeRichText ?? "", {
      splitParagraphBreaks: true,
    }),
    importedEditorHtml,
  );

  const exported = createExportFile(
    "resume",
    "docx",
    reloadedDraft?.resumeRichText ?? "",
  );
  const reimported = await importResumeFile({
    name: exported.filename,
    type: exported.mimeType,
    size: exported.blob.size,
    arrayBuffer: () => exported.blob.arrayBuffer(),
  });
  const emptyParagraphs = (content) =>
    (richDocumentToBlocks(content) ?? []).filter(
      (block) => block.kind === "paragraph" && block.text.length === 0,
    ).length;
  assert.equal(emptyParagraphs(reloadedDraft?.resumeRichText ?? ""), 2);
  assert.equal(emptyParagraphs(reimported.richText ?? ""), 2);
});

test("preserves link-free PDF blank-line positions through workspace reload", async () => {
  const sourceFile = repeatedBlankLinkFreePdf;
  const imported = await importResumeFile({
    name: "repeated-blank-lines.pdf",
    type: "application/pdf",
    size: sourceFile.byteLength,
    arrayBuffer: async () => sourceFile.buffer,
  });
  const expectedAuthoredLines = [
    "Before the intentional gaps",
    "",
    "Between the intentional gaps",
    "",
    "After the intentional gaps",
  ];

  assert.equal(imported.format, "pdf");
  assert.equal(imported.richText, undefined);
  assert.equal(imported.rawText.split("\n")[0], "Tailored Resume");
  assert.deepEqual(imported.rawText.split("\n").slice(1), expectedAuthoredLines);

  const indexedDB = new FakeIndexedDB();
  const storeOptions = {
    indexedDB,
    databaseName: "link-free-pdf-blank-lines-reload-test",
    idFactory: () => "record-1",
  };
  const store = createLocalStore(storeOptions);
  const resume = await store.createResume({
    rawText: imported.rawText,
    source: imported.source,
  });
  await store.saveWorkspaceDraft({
    resumeId: resume.id,
    resumeText: imported.rawText,
  });

  const reopenedStore = createLocalStore(storeOptions);
  const reloadedResume = await reopenedStore.getResume(resume.id);
  const reloadedDraft = await reopenedStore.getWorkspaceDraft();

  assert.equal(reloadedResume?.rawText.split("\n")[0], "Tailored Resume");
  assert.deepEqual(
    reloadedResume?.rawText.split("\n").slice(1),
    expectedAuthoredLines,
  );
  assert.deepEqual(
    reloadedDraft?.resumeText.split("\n").slice(1),
    expectedAuthoredLines,
  );
});

test("keeps unfinished drafts local without accepting provider credentials", async () => {
  const store = makeStore();
  const draft = await store.saveWorkspaceDraft({
    resumeText: "Unfinished resume",
    jobDescriptionText: "Unfinished job description",
  });
  assert.equal(draft.id, "active");
  assert.equal(draft.resumeText, "Unfinished resume");
  assert.equal("apiKey" in draft, false);

  const reopenedDraft = await store.saveWorkspaceDraft({
    jobDescriptionText: "Revised job description",
  });
  assert.equal(reopenedDraft.resumeText, "Unfinished resume");
  assert.equal(reopenedDraft.jobDescriptionText, "Revised job description");
  assert.ok(reopenedDraft.updatedAt);

  await store.deleteWorkspaceDraft();
  assert.equal(await store.getWorkspaceDraft(), undefined);
});

test("requires existing parents for related records", async () => {
  const store = makeStore();
  await assert.rejects(
    store.createResume({
      profileId: "missing-profile",
      rawText: "Resume",
      source: "paste",
    }),
    /Profile "missing-profile" was not found/,
  );
  await assert.rejects(
    store.createGeneration({
      profileId: "missing-profile",
      jdId: "missing-jd",
      type: "resume",
      content: "Generated content",
    }),
    /Profile "missing-profile" was not found/,
  );
});

class DevToolsClient {
  constructor(url) {
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.socket = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => {
      this.socket.addEventListener("open", resolve, { once: true });
      this.socket.addEventListener("error", reject, { once: true });
    });
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== undefined) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) {
          pending.reject(
            new Error(`${message.error.message} (${message.error.code})`),
          );
        } else {
          pending.resolve(message.result);
        }
        return;
      }

      const listeners = this.listeners.get(message.method);
      if (!listeners) return;
      for (const listener of [...listeners]) {
        listener(message);
      }
    });
  }

  async send(method, params = {}, sessionId) {
    await this.ready;
    const id = ++this.nextId;
    const result = new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    return result;
  }

  waitForEvent(method, sessionId, timeout = 10_000) {
    return new Promise((resolve, reject) => {
      const listeners = this.listeners.get(method) ?? new Set();
      this.listeners.set(method, listeners);
      const timer = setTimeout(() => {
        listeners.delete(listener);
        reject(new Error(`Timed out waiting for DevTools event "${method}".`));
      }, timeout);
      const listener = (message) => {
        if (message.sessionId !== sessionId) return;
        clearTimeout(timer);
        listeners.delete(listener);
        resolve(message.params);
      };
      listeners.add(listener);
    });
  }

  async close() {
    await this.ready.catch(() => undefined);
    this.socket.close();
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not determine a free port."));
        return;
      }
      server.close((error) => {
        if (error) reject(error);
        else resolve(address.port);
      });
    });
  });
}

async function waitForHttp(url, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = new Error(`HTTP ${response.status} from ${url}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw lastError ?? new Error(`Timed out waiting for ${url}.`);
}

async function stopProcess(processHandle) {
  if (!processHandle || processHandle.exitCode !== null) return;
  const exited = new Promise((resolve) => {
    processHandle.once("exit", resolve);
  });
  try {
    process.kill(-processHandle.pid, "SIGTERM");
  } catch {
    processHandle.kill("SIGTERM");
  }
  await Promise.race([
    exited,
    new Promise((resolve) => setTimeout(resolve, 1_000)),
  ]);
  if (processHandle.exitCode === null) {
    try {
      process.kill(-processHandle.pid, "SIGKILL");
    } catch {
      processHandle.kill("SIGKILL");
    }
  }
}

async function evaluate(client, sessionId, expression) {
  const result = await client.send(
    "Runtime.evaluate",
    {
      expression,
      awaitPromise: true,
      returnByValue: true,
    },
    sessionId,
  );
  if (result.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description ??
        result.exceptionDetails.text ??
        "Browser evaluation failed.",
    );
  }
  return result.result?.value;
}

async function reloadPage(client, sessionId, expectedDraft) {
  const loaded = client.waitForEvent("Page.loadEventFired", sessionId);
  await client.send("Page.reload", { ignoreCache: true }, sessionId);
  await loaded;
  await evaluate(
    client,
    sessionId,
    `new Promise((resolve) => {
      const check = () => document.querySelector('[data-testid="textarea-resume"]')
        ? resolve(true)
        : setTimeout(check, 20);
      check();
    })`,
  );
  if (!expectedDraft) return;

  const expectedValues = {
    resume: expectedDraft.resumeText,
    jobDescription: expectedDraft.jobDescriptionText,
  };
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (
      JSON.stringify(await readTextareas(client, sessionId)) ===
      JSON.stringify(expectedValues)
    ) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(
    `Timed out waiting for restored textareas ${JSON.stringify(expectedValues)}.`,
  );
}

async function readBrowserDraft(client, sessionId) {
  return evaluate(
    client,
    sessionId,
    `new Promise((resolve, reject) => {
      const request = indexedDB.open("draftline-local");
      request.onerror = () => reject(request.error ?? new Error("Could not open draft database."));
      request.onsuccess = () => {
        const database = request.result;
        let transaction;
        try {
          transaction = database.transaction("drafts", "readonly");
        } catch (error) {
          database.close();
          reject(error);
          return;
        }
        const recordRequest = transaction.objectStore("drafts").get("active");
        recordRequest.onsuccess = () => {
          database.close();
          resolve(recordRequest.result ?? null);
        };
        recordRequest.onerror = () => {
          database.close();
          reject(recordRequest.error ?? new Error("Could not read draft."));
        };
      };
    })`,
  );
}

async function waitForBrowserDraft(client, sessionId, expected) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    try {
      const draft = await readBrowserDraft(client, sessionId);
      if (
        draft?.resumeText === expected.resumeText &&
        draft?.jobDescriptionText === expected.jobDescriptionText
      ) {
        return draft;
      }
    } catch {
      // The app may still be creating the database and object stores.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(
    `Timed out waiting for IndexedDB draft ${JSON.stringify(expected)}.`,
  );
}

async function setTextarea(client, sessionId, testId, value) {
  const encodedId = JSON.stringify(testId);
  const encodedValue = JSON.stringify(value);
  await evaluate(
    client,
    sessionId,
    `(() => {
      const element = document.querySelector('[data-testid=' + ${encodedId} + ']');
      if (!element) throw new Error("Textarea was not found: " + ${encodedId});
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      ).set;
      setter.call(element, ${encodedValue});
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
      return element.value;
    })()`,
  );
}

async function setControlValue(client, sessionId, testId, value) {
  const encodedId = JSON.stringify(testId);
  const encodedValue = JSON.stringify(value);
  await evaluate(
    client,
    sessionId,
    `(() => {
      const element = document.querySelector('[data-testid=' + ${encodedId} + ']');
      if (!element) throw new Error("Control was not found: " + ${encodedId});
      const prototype = element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, "value").set;
      setter.call(element, ${encodedValue});
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
      return element.value;
    })()`,
  );
}

async function clickTestId(client, sessionId, testId) {
  const encodedId = JSON.stringify(testId);
  await evaluate(
    client,
    sessionId,
    `(() => {
      const element = document.querySelector('[data-testid=' + ${encodedId} + ']');
      if (!element) throw new Error("Element was not found: " + ${encodedId});
      element.click();
      return true;
    })()`,
  );
}

async function waitForTestId(client, sessionId, testId, timeout = 5_000) {
  const encodedId = JSON.stringify(testId);
  await evaluate(
    client,
    sessionId,
    `new Promise((resolve, reject) => {
      const deadline = Date.now() + ${timeout};
      const check = () => {
        if (document.querySelector('[data-testid=' + ${encodedId} + ']')) {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error("Timed out waiting for element: " + ${encodedId}));
          return;
        }
        setTimeout(check, 20);
      };
      check();
    })`,
  );
}

async function waitForTestIdText(
  client,
  sessionId,
  testId,
  expectedText,
  timeout = 5_000,
) {
  const encodedId = JSON.stringify(testId);
  const encodedText = JSON.stringify(expectedText);
  await evaluate(
    client,
    sessionId,
    `new Promise((resolve, reject) => {
      const deadline = Date.now() + ${timeout};
      const check = () => {
        const element = document.querySelector('[data-testid=' + ${encodedId} + ']');
        if (element && element.textContent.includes(${encodedText})) {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error("Timed out waiting for element text: " + ${encodedId}));
          return;
        }
        setTimeout(check, 20);
      };
      check();
    })`,
  );
}

async function waitForPageText(
  client,
  sessionId,
  expectedText,
  timeout = 5_000,
) {
  const encodedText = JSON.stringify(expectedText);
  await evaluate(
    client,
    sessionId,
    `new Promise((resolve, reject) => {
      const deadline = Date.now() + ${timeout};
      const check = () => {
        if (document.body.textContent.includes(${encodedText})) {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error("Timed out waiting for page text."));
          return;
        }
        setTimeout(check, 20);
      };
      check();
    })`,
  );
}

async function waitForMissingTestId(client, sessionId, testId, timeout = 5_000) {
  const encodedId = JSON.stringify(testId);
  await evaluate(
    client,
    sessionId,
    `new Promise((resolve, reject) => {
      const deadline = Date.now() + ${timeout};
      const check = () => {
        if (!document.querySelector('[data-testid=' + ${encodedId} + ']')) {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error("Timed out waiting for element to disappear: " + ${encodedId}));
          return;
        }
        setTimeout(check, 20);
      };
      check();
    })`,
  );
}

async function installJobDescriptionMock(client, sessionId) {
  await evaluate(
    client,
    sessionId,
    `(() => {
      const realFetch = window.fetch.bind(window);
      window.__jdMock = {
        mode: "success",
        requests: [],
        credentialRequests: [],
        credentials: [],
        nextCredentialId: 0,
      };
      window.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.url;
        const method = init?.method ?? "GET";
        if (url.endsWith("/api/provider-credentials")) {
          const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
          window.__jdMock.credentialRequests.push({ method, body });
          if (method === "GET") {
            return new Response(JSON.stringify(
              window.__jdMock.credentials.map(({ apiKey, ...metadata }) => metadata),
            ), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (method === "POST") {
            const now = new Date().toISOString();
            const credential = {
              id: "fixture-credential-" + (++window.__jdMock.nextCredentialId),
              provider: body.provider,
              apiKey: body.apiKey,
              options: body.options ?? {},
              ...(body.label ? { label: body.label } : {}),
              createdAt: now,
              updatedAt: now,
            };
            window.__jdMock.credentials.push(credential);
            const { apiKey, ...metadata } = credential;
            return new Response(JSON.stringify(metadata), {
              status: 201,
              headers: { "content-type": "application/json" },
            });
          }
        }
        const credentialPath = "/api/provider-credentials/";
        const credentialUrlIndex = url.indexOf(credentialPath);
        if (credentialUrlIndex >= 0) {
          const credentialRoute = url.slice(credentialUrlIndex + credentialPath.length);
          const [credentialId, action] = credentialRoute.split("/");
          const credential = window.__jdMock.credentials.find(
            (candidate) => candidate.id === credentialId,
          );
          const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
          window.__jdMock.credentialRequests.push({ method, body, credentialId, action });
          if (method === "POST" && action === "reveal" && credential) {
            return new Response(JSON.stringify({ apiKey: credential.apiKey }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response(JSON.stringify({
            error: {
              code: "not_found",
              message: "Credential not found.",
            },
          }), {
            status: 404,
            headers: { "content-type": "application/json" },
          });
        }
        if (!url.endsWith("/api/parse-jd")) {
          return realFetch(input, init);
        }
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
        window.__jdMock.requests.push(body);
        if (window.__jdMock.mode === "loading") {
          return new Promise(() => {});
        }
        if (window.__jdMock.mode === "failure") {
          return new Response(JSON.stringify({
            error: {
              code: "provider_error",
              message: "The provider request failed.",
              provider: "openai",
              retryable: true,
            },
          }), {
            status: 502,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify({
          requiredKeywords: ["TypeScript", "React"],
          preferredKeywords: ["GraphQL"],
          industry: "Technology",
          seniorityLevel: "Senior",
        }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      };
      return true;
    })()`,
  );
}

async function setJobDescriptionMockMode(client, sessionId, mode) {
  const encodedMode = JSON.stringify(mode);
  await evaluate(
    client,
    sessionId,
    `(() => {
      if (!window.__jdMock) throw new Error("Job-description mock is not installed.");
      window.__jdMock.mode = ${encodedMode};
      return window.__jdMock.mode;
    })()`,
  );
}

async function readJobDescriptionMockRequests(client, sessionId) {
  return evaluate(
    client,
    sessionId,
    `window.__jdMock?.requests ?? []`,
  );
}

async function readJobDescriptionCredentialRequests(client, sessionId) {
  return evaluate(
    client,
    sessionId,
    `window.__jdMock?.credentialRequests ?? []`,
  );
}

async function readTextareas(client, sessionId) {
  return evaluate(
    client,
    sessionId,
    `({
      resume: document.querySelector('[data-testid="textarea-resume"]')?.value,
      jobDescription: document.querySelector('[data-testid="textarea-job-description"]')?.value,
    })`,
  );
}

async function deleteBrowserDraft(client, sessionId) {
  await evaluate(
    client,
    sessionId,
    `import("/src/lib/indexed-db.ts").then(({ createLocalStore }) =>
      createLocalStore().deleteWorkspaceDraft()
    )`,
  );
}

async function launchBrowser(url, userDataDir) {
  const chromiumPath = process.env.CHROMIUM_PATH ?? "/repl/tools/bin/chromium";
  await access(chromiumPath);
  const remoteDebuggingPort = await getFreePort();
  const browser = spawn(
    chromiumPath,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      `--remote-debugging-port=${remoteDebuggingPort}`,
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { detached: true, stdio: "ignore" },
  );
  const browserEndpoint = `http://127.0.0.1:${remoteDebuggingPort}/json/version`;
  try {
    await waitForHttp(browserEndpoint);
    const version = await (await fetch(browserEndpoint)).json();
    const client = new DevToolsClient(version.webSocketDebuggerUrl);
    const { targetId } = await client.send("Target.createTarget", {
      url: "about:blank",
    });
    const { sessionId } = await client.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    await client.send("Page.enable", {}, sessionId);
    await client.send("Runtime.enable", {}, sessionId);
    await client.send("Network.enable", {}, sessionId);
    const loaded = client.waitForEvent("Page.loadEventFired", sessionId);
    await client.send("Page.navigate", { url }, sessionId);
    await loaded;
    return { browser, client, sessionId };
  } catch (error) {
    await stopProcess(browser);
    throw error;
  }
}

test("persists workspace drafts through a real browser reload without API submission", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(join(tmpdir(), "draftline-browser-"));
  let browser;
  let client;
  let clientSessionId;

  try {
    await waitForHttp(`http://127.0.0.1:${appPort}/`);
    ({
      browser,
      client,
      sessionId: clientSessionId,
    } = await launchBrowser(`http://127.0.0.1:${appPort}/`, browserProfile));
    const sessionId = clientSessionId;
    await waitForTestId(client, sessionId, "textarea-resume");
    const requests = [];
    client.listeners.set(
      "Network.requestWillBeSent",
      new Set([
        (message) => {
          if (message.sessionId === sessionId) requests.push(message.params);
        },
      ]),
    );

    const createdDraft = {
      resumeText: "Created resume text — local only",
      jobDescriptionText: "Created job description — local only",
    };
    await setTextarea(
      client,
      sessionId,
      "textarea-resume",
      createdDraft.resumeText,
    );
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      createdDraft.jobDescriptionText,
    );
    await waitForBrowserDraft(client, sessionId, createdDraft);
    await reloadPage(client, sessionId, createdDraft);
    assert.deepEqual(await readTextareas(client, sessionId), {
      resume: createdDraft.resumeText,
      jobDescription: createdDraft.jobDescriptionText,
    });

    const updatedDraft = {
      resumeText: "Updated resume text — still local",
      jobDescriptionText: "Updated job description — still local",
    };
    await setTextarea(
      client,
      sessionId,
      "textarea-resume",
      updatedDraft.resumeText,
    );
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      updatedDraft.jobDescriptionText,
    );
    await waitForBrowserDraft(client, sessionId, updatedDraft);
    await reloadPage(client, sessionId, updatedDraft);
    assert.deepEqual(await readTextareas(client, sessionId), {
      resume: updatedDraft.resumeText,
      jobDescription: updatedDraft.jobDescriptionText,
    });

    await deleteBrowserDraft(client, sessionId);
    assert.equal(await readBrowserDraft(client, sessionId), null);
    await reloadPage(client, sessionId);
    assert.deepEqual(await readTextareas(client, sessionId), {
      resume: "",
      jobDescription: "",
    });

    const submittedDraft = requests.some(
      (request) =>
        JSON.stringify(request).includes("local only") ||
        JSON.stringify(request).includes("still local"),
    );
    assert.equal(
      submittedDraft,
      false,
      "draft text must remain in IndexedDB and never be sent to the API",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("covers the job-description workflow with a mocked provider", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(join(tmpdir(), "jd-browser-"));
  let browser;
  let client;
  let clientSessionId;

  try {
    await waitForHttp(`http://127.0.0.1:${appPort}/`);
    ({
      browser,
      client,
      sessionId: clientSessionId,
    } = await launchBrowser(`http://127.0.0.1:${appPort}/`, browserProfile));
    const sessionId = clientSessionId;
    await installJobDescriptionMock(client, sessionId);
    await waitForTestId(client, sessionId, "provider-setup-notice");

    const jobDescription =
      "Senior frontend engineer to build reliable TypeScript and React products.";
    await setTextarea(client, sessionId, "textarea-job-description", jobDescription);

    // Parsing stays unavailable until a provider is configured, so no request
    // can be submitted from this state.
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-parse-job-description"]')?.disabled`,
      ),
      true,
    );
    assert.deepEqual(await readJobDescriptionMockRequests(client, sessionId), []);

    // Configure a test key through the encrypted provider-credential API path
    // used by the current settings UI.
    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await setControlValue(client, sessionId, "input-api-key", "test-provider-key");
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(
      client,
      sessionId,
      "Provider settings saved and encrypted in the database.",
    );
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "button-parse-job-description");

    // Client-side validation disables submission for whitespace-only input.
    await setTextarea(client, sessionId, "textarea-job-description", "   ");
    const validationState = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="button-parse-job-description"]')?.disabled`,
    );
    assert.equal(validationState, true);
    await setTextarea(client, sessionId, "textarea-job-description", jobDescription);

    // The loading state can be canceled without losing the source text.
    await setJobDescriptionMockMode(client, sessionId, "loading");
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "button-parse-job-description",
      "Parsing…",
    );
    await clickTestId(client, sessionId, "button-cancel-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "Parsing canceled",
    );
    assert.deepEqual(await readTextareas(client, sessionId), {
      resume: "",
      jobDescription,
    });

    // Provider failure is rendered as a safe message, then a retry succeeds.
    await setJobDescriptionMockMode(client, sessionId, "failure");
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "The provider request failed.",
    );
    await setJobDescriptionMockMode(client, sessionId, "success");
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );

    const parsedValues = await evaluate(
      client,
      sessionId,
      `({
        industry: document.querySelector('[data-testid="input-jd-industry"]')?.value,
        seniority: document.querySelector('[data-testid="input-jd-seniority"]')?.value,
        required: document.querySelector('[data-testid="textarea-jd-required-keywords"]')?.value,
        preferred: document.querySelector('[data-testid="textarea-jd-preferred-keywords"]')?.value,
      })`,
    );
    assert.deepEqual(parsedValues, {
      industry: "Technology",
      seniority: "Senior",
      required: "TypeScript, React",
      preferred: "GraphQL",
    });

    await setControlValue(client, sessionId, "input-jd-industry", "Product technology");
    await setControlValue(
      client,
      sessionId,
      "textarea-jd-required-keywords",
      "TypeScript, React, Accessibility",
    );
    await clickTestId(client, sessionId, "button-save-jd-corrections");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "corrections were saved",
    );

    const historyId = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid^="button-restore-jd-"]')?.dataset.testid.replace("button-restore-jd-", "")`,
    );
    assert.ok(historyId);
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="job-description-history"]')?.children.length`,
      ),
      1,
    );

    // Reset clears the active workspace while retaining the saved history.
    await clickTestId(client, sessionId, "button-reset-job-description");
    await waitForMissingTestId(client, sessionId, "parsed-job-description");
    assert.deepEqual(await readTextareas(client, sessionId), {
      resume: "",
      jobDescription: "",
    });
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="job-description-history"]')?.children.length`,
      ),
      1,
    );

    // Restoring returns both source text and the edited normalized insights.
    await clickTestId(client, sessionId, `button-restore-jd-${historyId}`);
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "Saved job description restored",
    );
    await waitForTestId(client, sessionId, "parsed-job-description");
    assert.deepEqual(await readTextareas(client, sessionId), {
      resume: "",
      jobDescription,
    });
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `({
          industry: document.querySelector('[data-testid="input-jd-industry"]')?.value,
          required: document.querySelector('[data-testid="textarea-jd-required-keywords"]')?.value,
        })`,
      ),
      {
        industry: "Product technology",
        required: "TypeScript, React, Accessibility",
      },
    );

    // Explicit deletion removes the saved record and clears the active JD.
    await clickTestId(client, sessionId, `button-delete-jd-${historyId}`);
    await waitForMissingTestId(client, sessionId, "job-description-history");
    await waitForMissingTestId(client, sessionId, "parsed-job-description");
    assert.deepEqual(await readTextareas(client, sessionId), {
      resume: "",
      jobDescription: "",
    });

    const requests = await readJobDescriptionMockRequests(client, sessionId);
    assert.ok(requests.length >= 3);
    assert.equal(
      requests.some((request) => request.apiKey === "test-provider-key"),
      true,
    );
    const credentialRequests = await readJobDescriptionCredentialRequests(
      client,
      sessionId,
    );
    assert.equal(
      credentialRequests.some(
        (request) =>
          request.method === "POST" &&
          request.body.apiKey === "test-provider-key",
      ),
      true,
      "saving the profile must use the credential API",
    );
    assert.equal(
      credentialRequests.some((request) => request.body.apiKey === undefined),
      true,
      "credential metadata and reveal requests must not require a plaintext key",
    );
    assert.equal(
      JSON.stringify(requests).includes("raw-upstream-provider-payload"),
      false,
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});
