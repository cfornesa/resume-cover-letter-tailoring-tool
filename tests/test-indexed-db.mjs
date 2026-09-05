import assert from "node:assert/strict";
import test from "node:test";

import { createLocalStore } from "../artifacts/resume-tailoring/src/lib/indexed-db.ts";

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
  assert.equal((await store.getResume(resume.id)).rawText, "An updated resume draft");
  assert.equal(
    (await store.getJobDescription(jd.id)).jdText,
    "An updated job description",
  );

  await store.deleteResume(resume.id);
  await store.deleteGeneration(generation.id);
  assert.equal(await store.getResume(resume.id), undefined);
  assert.equal(await store.getGeneration(generation.id), undefined);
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
  assert.deepEqual(await reopenedStore.getGeneration(generation.id), generation);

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
  assert.equal(await reopenedStore.getGeneration(secondGeneration.id), undefined);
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