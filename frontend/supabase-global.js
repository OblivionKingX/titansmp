// supabase-global.js
// Single entry point for the whole site. It exposes the same function names the
// pages used with Firebase, so page code stays the same while every read and
// write goes to Supabase.
//
// Legacy alias: window.supabaseApp is the same object (window.supabaseApp also
// points to it so older snippets keep working).

import { supabase, app, fs, storage, functions } from './supabase-client.js?v=20261211b';
import {
  getAuth, getDatabase, getFirestore, getStorage, getFunctions,
  initializeApp, getApps, getApp,
  auth, onAuthStateChanged, signOut,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile,
  verifySignupCode, resendSignupCode,
  GoogleAuthProvider, signInWithPopup,
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs,
  where, orderBy, limit, fQuery, fOrderBy, fsTimestamp, serverTimestamp as fsServerTimestamp,
  sRef, uploadBytes, getDownloadURL,
  httpsCallable
} from './supabase-client.js?v=20261211b';
import {
  db, ref, child, onValue, get, set, update, push, remove,
  query, orderByChild, orderByKey, limitToLast, limitToFirst, equalTo, startAt, endAt,
  serverTimestamp, increment, onDisconnect
} from './supabase-db.js?v=20261211b';

export {
  supabase, app, auth, db, fs, storage, functions,
  getAuth, getDatabase, getFirestore, getStorage, getFunctions,
  initializeApp, getApps, getApp,
  onAuthStateChanged, signOut, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, updateProfile, verifySignupCode, resendSignupCode,
  GoogleAuthProvider, signInWithPopup,
  ref, child, onValue, get, set, update, push, remove,
  query, orderByChild, orderByKey, limitToLast, limitToFirst, equalTo, startAt, endAt,
  serverTimestamp, increment, onDisconnect,
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs,
  where, orderBy, limit, fQuery, fOrderBy, fsTimestamp, fsServerTimestamp,
  sRef, uploadBytes, getDownloadURL, httpsCallable
};

// Aliases kept for older page snippets.
export const fQueryAlias = fQuery;
export const fsDoc = doc;
export const fsGetDoc = getDoc;
export const fsSetDoc = setDoc;
export const fsUpdateDoc = updateDoc;
export const fsDeleteDoc = deleteDoc;
export const fsCollection = collection;
export const fsGetDocs = getDocs;
export const fsWhere = where;
export const fsLimit = limit;
export const fsQuery = fQuery;
export const sRefAlias = sRef;
export const storageRef = sRef;

const api = {
  supabase, app, auth, db, fs, storage, functions,
  getAuth, getDatabase, getFirestore, getStorage, getFunctions,
  initializeApp, getApps, getApp,
  onAuthStateChanged, signOut, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, updateProfile, verifySignupCode, resendSignupCode,
  GoogleAuthProvider, signInWithPopup,
  ref, child, onValue, get, set, update, push, remove,
  query, orderByChild, orderByKey, limitToLast, limitToFirst, equalTo, startAt, endAt,
  serverTimestamp, increment, onDisconnect,
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs,
  where, orderBy, limit, fQuery, fOrderBy, fsTimestamp,
  fsDoc, fsGetDoc, fsSetDoc, fsUpdateDoc, fsDeleteDoc,
  fsCollection, fsGetDocs, fsWhere, fsLimit, fsQuery,
  sRef, storageRef, uploadBytes, getDownloadURL,
  httpsCallable
};

if (typeof window !== 'undefined') {
  window.supabaseApp = api;
  // Legacy name used by older page snippets.
  window.supabaseApp = api;
  window.supabaseClient = supabase;
}

export default api;
