import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  onSnapshot,
  writeBatch
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import { firebaseConfig, groupId } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
const db = getFirestore(app);
const groupPath = `groups/${groupId}`;
const metadataRef = doc(db, groupPath, "meta", "state");
const playersRef = collection(db, groupPath, "players");
const gamesRef = collection(db, groupPath, "games");

const emptyState = () => ({
  players: [],
  round: { id: null, eveningPlayerIds: [], seatIds: [], dealerId: null },
  games: [],
  gameBases: { ruf: 10, solo: 50, ramsch: 10, wenz: 30 },
  bockRules: null,
  gameBasesVersion: 1,
  currentDay: null,
  closedDays: []
});

function fromSnapshots(metadataSnapshot, playersSnapshot, gamesSnapshot) {
  const metadata = metadataSnapshot.exists() ? metadataSnapshot.data() : {};
  return {
    ...emptyState(),
    ...metadata,
    players: playersSnapshot.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })),
    games: gamesSnapshot.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }))
  };
}

async function ensureMember(uid) {
  const memberRef = doc(db, groupPath, "members", uid);
  const member = await getDoc(memberRef);
  if (!member.exists()) {
    throw new Error(
      `Kein Mitgliedsdokument für UID ${uid} gefunden. Erwartet wird ` +
      `groups/${groupId}/members/${uid} im Firebase-Projekt ${firebaseConfig.projectId}.`
    );
  }
  return member.data();
}

export async function loadCloudState(uid) {
  const member = await ensureMember(uid);
  const [metadata, players, games] = await Promise.all([
    getDoc(metadataRef),
    getDocs(playersRef),
    getDocs(gamesRef)
  ]);
  return {
    state: fromSnapshots(metadata, players, games),
    hasData: metadata.exists() || !players.empty || !games.empty,
    canInitialize: member.role === "admin"
  };
}

export function watchCloudState(onState, onError) {
  let metadata;
  let players;
  let games;
  const ready = new Set();

  function emit(part, snapshot) {
    if (part === "metadata") metadata = snapshot;
    if (part === "players") players = snapshot;
    if (part === "games") games = snapshot;
    ready.add(part);
    if (ready.size === 3) onState(fromSnapshots(metadata, players, games));
  }

  const unsubscribers = [
    onSnapshot(metadataRef, (snapshot) => emit("metadata", snapshot), onError),
    onSnapshot(playersRef, (snapshot) => emit("players", snapshot), onError),
    onSnapshot(gamesRef, (snapshot) => emit("games", snapshot), onError)
  ];
  return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
}

function equal(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export async function saveCloudChanges(previous, next) {
  const metadata = {
    round: next.round,
    gameBases: next.gameBases,
    bockRules: next.bockRules || null,
    gameBasesVersion: next.gameBasesVersion,
    currentDay: next.currentDay,
    closedDays: next.closedDays
  };
  const previousMetadata = {
    round: previous.round,
    gameBases: previous.gameBases,
    bockRules: previous.bockRules || null,
    gameBasesVersion: previous.gameBasesVersion,
    currentDay: previous.currentDay,
    closedDays: previous.closedDays
  };

  const operations = [];
  const addOperation = (type, reference, data) => operations.push({ type, reference, data });
  function collectChanges(reference, before, after) {
    const oldItems = new Map((before || []).map((item) => [item.id, item]));
    const newItems = new Map((after || []).map((item) => [item.id, item]));
    oldItems.forEach((item, id) => {
      if (!newItems.has(id)) addOperation("delete", doc(reference, id));
    });
    newItems.forEach((item, id) => {
      if (!oldItems.has(id) || !equal(oldItems.get(id), item)) {
        const { id: ignoredId, ...data } = item;
        addOperation("set", doc(reference, id), data);
      }
    });
  }

  collectChanges(playersRef, previous.players, next.players);
  collectChanges(gamesRef, previous.games, next.games);
  if (!equal(previousMetadata, metadata)) {
    addOperation("set", metadataRef, metadata);
  }
  if (!operations.length) return;

  for (let index = 0; index < operations.length; index += 450) {
    const batch = writeBatch(db);
    operations.slice(index, index + 450).forEach((operation) => {
      if (operation.type === "delete") batch.delete(operation.reference);
      else batch.set(operation.reference, operation.data);
    });
    await batch.commit();
  }
}

export async function importLocalState(localState) {
  const member = await ensureMember(auth.currentUser.uid);
  if (member.role !== "admin") {
    throw new Error("Nur ein Spielrunden-Admin darf die Cloud-Runde initialisieren oder lokale Daten importieren.");
  }
  const [metadata, players, games] = await Promise.all([
    getDoc(metadataRef),
    getDocs(playersRef),
    getDocs(gamesRef)
  ]);
  if (metadata.exists() || !players.empty || !games.empty) {
    throw new Error("In Firebase sind bereits Daten vorhanden. Der lokale Import wurde abgebrochen.");
  }

  const operations = [
    ...localState.players.map((item) => ({ reference: doc(playersRef, item.id), data: item })),
    ...localState.games.map((item) => ({ reference: doc(gamesRef, item.id), data: item })),
    {
      reference: metadataRef,
      data: {
        round: localState.round,
        gameBases: localState.gameBases,
        bockRules: localState.bockRules || null,
        gameBasesVersion: localState.gameBasesVersion,
        currentDay: localState.currentDay,
        closedDays: localState.closedDays
      }
    }
  ];

  for (let index = 0; index < operations.length; index += 450) {
    const batch = writeBatch(db);
    operations.slice(index, index + 450).forEach(({ reference, data }) => {
      const { id: ignoredId, ...fields } = data;
      batch.set(reference, fields);
    });
    await batch.commit();
  }
}

export function signIn(email, password) {
  return signInWithEmailAndPassword(auth, email, password);
}

export function signOutCurrentUser() {
  return signOut(auth);
}

export function observeAuth(callback, onError) {
  return onAuthStateChanged(auth, callback, onError);
}
