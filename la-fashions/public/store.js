// Data layer. Two backends with one interface:
//  - local:    browser storage on this device (demo mode, no Firebase config)
//  - firebase: Firestore + Firebase Auth (once firebase-config.js is filled in)
const SDK = 'https://www.gstatic.com/firebasejs/11.0.2';

export const newId = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/-/g, '').slice(0, 20);

export async function createStore(config) {
  return config ? firebaseStore(config) : localStore();
}

function localStore() {
  const subs = {};
  const key = (c) => 'lafashions:' + c;
  const read = (c) => JSON.parse(localStorage.getItem(key(c)) || '[]');
  const write = (c, rows) => {
    localStorage.setItem(key(c), JSON.stringify(rows));
    (subs[c] || []).forEach((cb) => cb(rows));
  };
  return {
    mode: 'local',
    auth: {
      onChange(cb) { cb({ uid: 'local', email: '', name: 'Owner' }); },
      async signOut() {},
    },
    async claim() { return { role: 'owner', approved: true }; },
    subscribe(col, cb) {
      (subs[col] ||= []).push(cb);
      cb(read(col));
      return () => { subs[col] = subs[col].filter((x) => x !== cb); };
    },
    async batch(ops) {
      const touched = {};
      for (const op of ops) {
        const rows = (touched[op.col] ||= read(op.col));
        const i = rows.findIndex((r) => r.id === op.id);
        if (op.type === 'delete') { if (i >= 0) rows.splice(i, 1); continue; }
        if (op.type === 'set') {
          const row = { ...op.data, id: op.id };
          if (i >= 0) rows[i] = row; else rows.push(row);
          continue;
        }
        if (i < 0) continue;
        rows[i] = { ...rows[i], ...(op.data || {}) };
        for (const [f, n] of Object.entries(op.inc || {})) rows[i][f] = (Number(rows[i][f]) || 0) + n;
      }
      for (const [c, rows] of Object.entries(touched)) write(c, rows);
    },
  };
}

async function firebaseStore(config) {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-auth.js`),
    import(`${SDK}/firebase-firestore.js`),
  ]);
  const app = initializeApp(config);
  const auth = A.getAuth(app);
  let db;
  try {
    db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) });
  } catch {
    db = F.getFirestore(app);
  }
  const ref = (col, id) => F.doc(db, col, id);
  return {
    mode: 'firebase',
    auth: {
      onChange(cb) {
        A.onAuthStateChanged(auth, (u) => cb(u ? { uid: u.uid, email: u.email || '', name: u.displayName || (u.email || '').split('@')[0] } : null));
      },
      signIn: (email, pw) => A.signInWithEmailAndPassword(auth, email, pw),
      signUp: async (email, pw, name) => {
        const c = await A.createUserWithEmailAndPassword(auth, email, pw);
        if (name) await A.updateProfile(c.user, { displayName: name });
      },
      google: () => A.signInWithPopup(auth, new A.GoogleAuthProvider()),
      reset: (email) => A.sendPasswordResetEmail(auth, email),
      signOut: () => A.signOut(auth),
    },
    // Works out who this person is. The first person ever to sign in becomes the owner.
    async claim(user) {
      const ownerRef = ref('meta', 'owner');
      let owner = await F.getDoc(ownerRef);
      if (!owner.exists()) {
        try { await F.setDoc(ownerRef, { uid: user.uid, email: user.email, at: new Date().toISOString() }); } catch { /* someone else claimed first */ }
        owner = await F.getDoc(ownerRef);
      }
      const isOwner = owner.exists() && owner.data().uid === user.uid;
      const meRef = ref('users', user.uid);
      let me = await F.getDoc(meRef);
      if (!me.exists()) {
        await F.setDoc(meRef, { name: user.name, email: user.email, role: isOwner ? 'owner' : 'staff', approved: isOwner, at: new Date().toISOString() });
        me = await F.getDoc(meRef);
      }
      return isOwner ? { role: 'owner', approved: true } : { role: 'staff', approved: me.data().approved === true };
    },
    subscribe(col, cb, onError) {
      return F.onSnapshot(F.collection(db, col), (snap) => cb(snap.docs.map((d) => ({ ...d.data(), id: d.id }))), onError || (() => {}));
    },
    async batch(ops) {
      const b = F.writeBatch(db);
      for (const op of ops) {
        if (op.type === 'delete') b.delete(ref(op.col, op.id));
        else if (op.type === 'set') b.set(ref(op.col, op.id), op.data);
        else {
          const data = { ...(op.data || {}) };
          for (const [f, n] of Object.entries(op.inc || {})) data[f] = F.increment(n);
          b.update(ref(op.col, op.id), data);
        }
      }
      await b.commit();
    },
  };
}
