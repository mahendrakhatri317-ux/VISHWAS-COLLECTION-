import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  PhoneAuthProvider,
  RecaptchaVerifier,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  serverTimestamp,
  setDoc,
  Timestamp,
  writeBatch,
} from 'firebase/firestore';
import { firebaseConfig } from './firebase-config.js';

const $ = (id) => document.getElementById(id);
window.startBarcodeCameraScan = async (video, onBarcode) => {
  const { BrowserMultiFormatReader } = await import('@zxing/browser');
  const reader = new BrowserMultiFormatReader();
  return reader.decodeFromVideoDevice(undefined, video, (result, _error, controls) => {
    if (result) {
      controls.stop();
      onBarcode(result.getText());
    }
  });
};
const native = Capacitor.isNativePlatform();
const configReady = ['apiKey', 'authDomain', 'projectId', 'appId', 'messagingSenderId']
  .every((key) => firebaseConfig[key] && !firebaseConfig[key].includes('YOUR_'));
let auth;
let store;
let user;
let shopId;
let shopRole;
let phoneConfirmation;
let phoneVerificationId;
let phoneCodeListener;
let recaptcha;
let syncTimer;
let syncQueue = Promise.resolve();
const buckets = ['products', 'customers', 'invoices', 'payments', 'purchases', 'expenses'];

function status(message, error = false) {
  const target = $('authStatus');
  target.textContent = window.translateUIText ? window.translateUIText(message) : message;
  target.style.color = error ? '#a12b31' : '';
}

function render(html) {
  $('authForm').innerHTML = html;
  window.applyLanguage?.($('authScreen'));
  status('');
}

function explain(error) {
  const messages = {
    'auth/invalid-email': 'Enter a valid email address, such as name@example.com.',
    'auth/invalid-credential': 'Email or password is incorrect.',
    'auth/user-not-found': 'No account found. Create an account first.',
    'auth/wrong-password': 'Email or password is incorrect.',
    'auth/email-already-in-use': 'That email already has an account. Sign in instead or reset your password.',
    'auth/weak-password': 'Choose a password with at least 6 characters.',
    'auth/invalid-phone-number': 'Enter the phone number in international format, such as +919876543210.',
    'auth/invalid-app-credential': 'Phone verification could not validate this browser. Refresh the page and check that this site domain is authorized in Firebase Authentication.',
    'auth/captcha-check-failed': 'Phone verification failed. Complete the reCAPTCHA check and try again.',
    'auth/missing-client-identifier': 'Phone verification could not identify this browser. Refresh the page and try again.',
    'auth/quota-exceeded': 'Firebase SMS quota has been reached. Try later or check the phone-authentication quota in Firebase Console.',
    'auth/billing-not-enabled': 'Firebase requires billing to send this SMS. Check the project billing and phone-authentication settings.',
    'auth/app-not-authorized': 'This website is not authorized for phone sign-in. Add its domain under Firebase Authentication → Settings → Authorized domains.',
    'auth/unauthorized-domain': 'This website domain is not authorized. Add it under Firebase Authentication → Settings → Authorized domains.',
    'auth/invalid-verification-id': 'This SMS request has expired. Send a new code and try again.',
    'auth/network-request-failed': 'Could not reach Firebase. Check your internet connection and try again.',
    'auth/too-many-requests': 'Too many attempts. Wait a while, then try again.',
    'auth/invalid-verification-code': 'That SMS code is not valid. Try again.',
    'auth/configuration-not-found': 'Firebase Authentication is not initialized for this project. In Firebase Console, open Authentication and select Get started.',
    'auth/operation-not-allowed': 'This sign-in method is not enabled. Enable Email/Password or Phone under Firebase Console → Authentication → Sign-in method.',
    'CONFIGURATION_NOT_FOUND': 'Firebase Authentication is not initialized for this project. In Firebase Console, open Authentication and select Get started.',
    'permission-denied': 'Firebase denied this shop action. If creating a shop, make sure the latest firestore.rules are published in Firebase Console. If joining, use a valid invitation for this signed-in account.',
    'unavailable': 'Firebase is temporarily unavailable. Check your internet connection and try again.',
  };
  return messages[error.code] || error.message || 'Something went wrong. Please try again.';
}

function run(action) {
  return async (event) => {
    event?.preventDefault();
    try {
      status('Please wait…');
      await action();
    } catch (error) {
      status(explain(error), true);
    }
  };
}

function requireEmail() {
  const input = $('email');
  input.value = input.value.trim();
  if (!input.value || !input.validity.valid) {
    input.reportValidity();
    throw new Error('Enter a valid email address.');
  }
  return input.value;
}

function showSetup() {
  $('authKicker').textContent = 'STAFF & OWNER ACCESS';
  $('authIntro').textContent = 'Cloud sign-in is not configured, so shop data and sync are unavailable.';
  render(`
    <form>
      <label>Email<input type="email" autocomplete="username" placeholder="you@example.com" disabled></label>
      <label>Password<input type="password" autocomplete="current-password" placeholder="At least 6 characters" disabled></label>
      <button type="button" disabled>Sign in</button>
      <button class="secondary" type="button" disabled>Create account</button>
      <button class="secondary" type="button" disabled>Reset password</button>
    </form>
    <hr><h3>Sign in with SMS code</h3>
    <label>Phone number<input type="tel" autocomplete="tel" placeholder="+919876543210" disabled></label>
    <button type="button" disabled>Send SMS code</button>
    <div class="auth-notice"><strong>Login setup is required</strong>Add your Firebase project settings to <code>src/firebase-config.js</code> and enable Email/Password and Phone sign-in in Firebase Authentication. Then these login options will be active.</div>
  `);
  status('Firebase is not configured. Login is currently unavailable.', true);
}

function showLogin(notice = '') {
  document.body.classList.remove('authenticated');
  $('authScreen').hidden = false;
  $('authTitle').textContent = 'Sign in to your shop';
  $('authKicker').textContent = 'STAFF & OWNER ACCESS';
  $('authIntro').textContent = 'Sign in to access your shop across devices. New owners can create a shop; staff need an owner invitation.';
  render(`
    <form id="emailForm">
      <label>Email<input id="email" type="email" autocomplete="username" placeholder="Enter your email" required></label>
      <label>Password<input id="password" type="password" autocomplete="current-password" minlength="6" placeholder="Enter your password" required></label>
      <button type="submit">Sign in</button>
      <button id="createAccount" class="secondary" type="button">Create account</button>
      <button id="resetPassword" class="secondary" type="button">Reset password</button>
    </form>
    <hr><h3>Sign in with SMS code</h3>
    <p>Use your number with country code (for example, +91…). A new phone number creates an account after verification.</p>
    <form id="phoneForm"><label>Phone number<input id="phone" type="tel" autocomplete="tel" placeholder="Enter phone number, e.g. +919876543210" required></label><button type="submit">Send SMS code</button></form>
    <div id="recaptcha-container"></div>
  `);
  if (notice) status(notice);
  $('emailForm').addEventListener('submit', run(async () => {
    await signInWithEmailAndPassword(auth, requireEmail(), $('password').value);
  }));
  $('createAccount').addEventListener('click', showCreateAccount);
  $('resetPassword').addEventListener('click', run(async () => {
    const email = requireEmail();
    await sendPasswordResetEmail(auth, email);
    status('Password reset email sent. Check your inbox.');
  }));
  $('phoneForm').addEventListener('submit', run(async () => {
    const phoneInput = $('phone');
    let phoneNumber = phoneInput.value.trim().replace(/[()\s-]/g, '');
    if (/^\d{10}$/.test(phoneNumber)) phoneNumber = `+91${phoneNumber}`;
    else if (/^91\d{10}$/.test(phoneNumber)) phoneNumber = `+${phoneNumber}`;
    if (!/^\+[1-9]\d{7,14}$/.test(phoneNumber)) {
      throw new Error('Enter the phone number in E.164 format, such as +919876543210.');
    }
    phoneInput.value = phoneNumber;
    if (native) {
      phoneVerificationId = null;
      await FirebaseAuthentication.signInWithPhoneNumber({ phoneNumber, timeout: 0 });
      status('Sending SMS…');
    } else {
      recaptcha?.clear();
      recaptcha = new RecaptchaVerifier(auth, 'recaptcha-container', { size: 'normal' });
      try {
        phoneConfirmation = await signInWithPhoneNumber(auth, phoneNumber, recaptcha);
        showPhoneCode();
        status('SMS code sent.');
      } catch (error) {
        recaptcha.clear();
        recaptcha = null;
        throw error;
      }
    }
  }));
}

function showCreateAccount() {
  document.body.classList.remove('authenticated');
  $('authScreen').hidden = false;
  $('authTitle').textContent = 'Create your account';
  $('authKicker').textContent = 'NEW ACCOUNT';
  $('authIntro').textContent = 'Create a login with your email and password. You can set up your shop immediately after registration.';
  render(`
    <form id="createAccountForm">
      <label>Email<input id="newEmail" type="email" autocomplete="email" placeholder="Enter your email" required></label>
      <label>Password<input id="newPassword" type="password" autocomplete="new-password" minlength="6" placeholder="At least 6 characters" required></label>
      <label>Confirm password<input id="confirmPassword" type="password" autocomplete="new-password" minlength="6" placeholder="Re-enter your password" required></label>
      <button type="submit">Create account</button>
      <button id="backToSignIn" class="secondary" type="button">Back to sign in</button>
    </form>
  `);
  $('backToSignIn').addEventListener('click', () => showLogin());
  $('createAccountForm').addEventListener('submit', run(async () => {
    const password = $('newPassword').value;
    if (password !== $('confirmPassword').value) {
      $('confirmPassword').setCustomValidity('Passwords do not match.');
      $('confirmPassword').reportValidity();
      $('confirmPassword').setCustomValidity('');
      status('Passwords do not match. Enter the same password in both fields.', true);
      return;
    }
    await createUserWithEmailAndPassword(auth, $('newEmail').value.trim(), password);
  }));
}

function showPhoneCode() {
  $('authForm').insertAdjacentHTML('beforeend', `
    <form id="codeForm"><label>SMS code<input id="smsCode" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="Enter 6-digit code" required></label><button type="submit">Verify code</button></form>
  `);
  $('codeForm').addEventListener('submit', run(async () => {
    const code = $('smsCode').value.trim();
    if (native) {
      if (!phoneVerificationId) throw new Error('Wait for the SMS, then enter the code.');
      const credential = PhoneAuthProvider.credential(phoneVerificationId, code);
      await signInWithCredential(auth, credential);
    } else {
      await phoneConfirmation.confirm(code);
    }
  }));
}

async function continueSignedInUser(signedInUser) {
  user = signedInUser;
  const profile = await getDoc(doc(store, 'userShops', user.uid));
  if (profile.exists()) await readShop(profile.data());
  else showShopChoices();
}

async function readShop(userShop) {
  const id = userShop.shopId;
  const ref = doc(store, 'shops', id);
  const membership = await getDoc(doc(ref, 'members', user.uid));
  if (!membership.exists()) throw new Error('This account is not a member of that shop. Ask the owner for an invitation.');
  const role = membership.data().role;
  if (!['owner', 'staff'].includes(role)) throw new Error('Shop membership is not valid.');
  const state = await getDoc(doc(ref, 'state', 'current'));
  const data = state.exists() ? state.data() : null;
  const result = data?.set ? { ...window.getEmptyShop(), ...data } : window.getEmptyShop();
  for (const bucket of buckets) {
    const items = await getDocs(collection(ref, 'records', bucket, 'items'));
    result[bucket] = items.docs
      .map((snapshot) => {
        const { _order, ...item } = snapshot.data();
        return { item, order: _order ?? 0 };
      })
      .sort((a, b) => a.order - b.order)
      .map(({ item }) => item);
  }
  shopId = id;
  shopRole = role;
  window.ShopCloud.shopId = id;
  window.ShopCloud.role = role;
  window.activateShopWorkspace(result);
  const footer = document.querySelector('.sidebar-footer');
  if (footer) {
    footer.innerHTML = `Cloud sync ready · ${role}<small>${user.email || user.phoneNumber || ''}</small>`;
    window.applyLanguage?.(footer);
  }
}

function showShopChoices() {
  $('authTitle').textContent = 'Set up your shop';
  $('authKicker').textContent = 'ACCOUNT READY';
  $('authIntro').textContent = 'Your signed-in account is ready. Create a shop as its owner or join a shop with an invitation code.';
  render(`
    <form id="joinForm"><h3>Join an existing shop</h3>
      <label>Owner invitation code<input id="inviteCode" autocomplete="off" placeholder="Enter invitation code" required></label>
      <button type="submit">Join shop</button>
    </form>
    <hr>
    <form id="ownerForm"><h3>Create a new shop</h3>
      <label>Shop name<input id="shopName" value="VISHWAS COLLECTION" placeholder="Enter shop name" required></label>
      <label>Owner name<input id="ownerName" placeholder="Enter owner name"></label>
      <label><input id="migrateLocal" type="checkbox"> Import this device's existing local billing data into this new shop</label>
      <button type="submit">Create shop</button>
    </form>
    <button id="signOutChoice" class="secondary" type="button">Sign out</button>
  `);
  $('joinForm').addEventListener('submit', run(async () => {
    const code = $('inviteCode').value.trim().toUpperCase();
    if (!/^[A-Z0-9-]{8,32}$/.test(code)) throw new Error('Enter the complete invitation code from the shop owner.');
    const existing = await getDoc(doc(store, 'userShops', user.uid));
    if (existing.exists()) {
      await readShop(existing.data());
      return;
    }
    if (user.email && !user.emailVerified) {
      throw new Error('Email invitations require a verified email address. Verify it in Firebase, then sign in again, or ask the owner for a phone invitation.');
    }
    const inviteRef = doc(store, 'invites', code);
    const invite = await getDoc(inviteRef);
    if (!invite.exists() || invite.data().expiresAt.toMillis() <= Date.now()) {
      throw new Error('This invitation is invalid or expired. Ask the owner for a new one.');
    }
    const inviteData = invite.data();
    const emailMatches = user.email && inviteData.email === user.email.toLowerCase();
    const phoneMatches = user.phoneNumber && inviteData.phone === user.phoneNumber;
    if (!emailMatches && !phoneMatches) {
      throw new Error('Sign in with the email or verified phone number this invitation was sent to.');
    }
    const joinBatch = writeBatch(store);
    joinBatch.set(doc(store, 'shops', inviteData.shopId, 'members', user.uid), {
      uid: user.uid,
      role: 'staff',
      email: user.email?.toLowerCase() || '',
      phone: user.phoneNumber || '',
      inviteCode: code,
      joinedAt: serverTimestamp(),
    });
    joinBatch.set(doc(store, 'userShops', user.uid), { shopId: inviteData.shopId });
    await joinBatch.commit();
    await readShop({ shopId: inviteData.shopId });
  }));
  $('ownerForm').addEventListener('submit', run(async () => {
    let step = 'creating the shop record';
    try {
      const localData = $('migrateLocal').checked ? window.readLocalShop() : null;
      const data = localData || window.getEmptyShop();
      data.set.name = $('shopName').value.trim();
      data.set.owner = $('ownerName').value.trim();
      const newShopId = user.uid;
      const shopRef = doc(store, 'shops', newShopId);
      await setDoc(shopRef, { ownerUid: user.uid, name: data.set.name, createdAt: serverTimestamp() });
      const ownerMember = doc(shopRef, 'members', user.uid);
      step = 'creating your shop-owner access';
      if (!(await getDoc(ownerMember)).exists()) {
        await setDoc(ownerMember, {
          uid: user.uid, role: 'owner', email: user.email?.toLowerCase() || '',
          phone: user.phoneNumber || '', joinedAt: serverTimestamp(),
        });
      }
      step = 'saving your shop profile';
      await setDoc(doc(store, 'userShops', user.uid), { shopId: newShopId });
      const initialSettings = { ...data.set };
      delete initialSettings.pin;
      step = 'saving your shop settings';
      await setDoc(doc(shopRef, 'state', 'current'), {
        set: initialSettings,
        seq: data.seq,
        updatedAt: serverTimestamp(),
      });
      step = 'importing your existing billing data';
      await syncRecords(newShopId, data);
      if (localData) {
        localStorage.setItem(`vishwas_shop_v1_migrated_${newShopId}`, '1');
        if (localData.set.pin) localStorage.setItem(`vishwas_shop_v1_device_pin_${newShopId}`, localData.set.pin);
      }
      step = 'opening your shop workspace';
      await readShop({ shopId: newShopId });
    } catch (error) {
      if (error?.code === 'permission-denied') {
        throw new Error(`Firebase denied ${step}. Confirm the latest shop-access rules are published in Firebase Console, then retry.`);
      }
      throw error;
    }
  }));
  $('signOutChoice').addEventListener('click', run(() => firebaseSignOut(auth)));
}

async function syncRecords(id, data) {
  const shopRef = doc(store, 'shops', id);
  for (const bucket of buckets) {
    const bucketRef = collection(shopRef, 'records', bucket, 'items');
    const previous = await getDocs(bucketRef);
    const nextIds = new Set((data[bucket] || []).map((item, index) => item.id || `item-${index}`));
    const writes = [];
    previous.docs.forEach((snapshot) => {
      if (!nextIds.has(snapshot.id)) writes.push({ type: 'delete', ref: snapshot.ref });
    });
    (data[bucket] || []).forEach((item, index) => {
      const id = item.id || `item-${index}`;
      writes.push({ type: 'set', ref: doc(bucketRef, id), value: { ...item, _order: index } });
    });
    for (let offset = 0; offset < writes.length; offset += 450) {
      const batch = writeBatch(store);
      writes.slice(offset, offset + 450).forEach((write) => {
        if (write.type === 'delete') batch.delete(write.ref);
        else batch.set(write.ref, write.value);
      });
      await batch.commit();
    }
  }
}

function scheduleSync(data) {
  if (!shopId || !store) return;
  const targetShopId = shopId;
  const targetUserUid = user.uid;
  const snapshot = JSON.parse(JSON.stringify(data));
  const pinKey = `vishwas_shop_v1_device_pin_${targetShopId}`;
  if (snapshot.set.pin) localStorage.setItem(pinKey, snapshot.set.pin);
  else localStorage.removeItem(pinKey);
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncQueue = syncQueue.then(async () => {
      if (shopId !== targetShopId || user?.uid !== targetUserUid) return;
      const shopRef = doc(store, 'shops', targetShopId);
      const settings = { ...snapshot.set };
      delete settings.pin;
      await setDoc(doc(shopRef, 'state', 'current'), { set: settings, seq: snapshot.seq, updatedAt: serverTimestamp() });
      await syncRecords(targetShopId, snapshot);
    }).then(() => {
      if (shopId !== targetShopId) return;
      const footer = document.querySelector('.sidebar-footer');
      if (footer) footer.innerHTML = `Cloud sync ready · ${shopRole}<small>Changes synced</small>`;
    }).catch((error) => {
      if (shopId !== targetShopId) return;
      status(`Cloud sync failed: ${explain(error)} Your device copy is still saved.`, true);
      const footer = document.querySelector('.sidebar-footer');
      if (footer) footer.innerHTML = `Sync error · retry after reconnecting<small>Local copy saved</small>`;
    });
  }, 700);
}

async function createInvite(identity) {
  if (shopRole !== 'owner' || !shopId) throw new Error('Only the shop owner can invite staff.');
  const value = identity.trim();
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  const isPhone = /^\+[1-9]\d{7,14}$/.test(value);
  if (!isEmail && !isPhone) throw new Error('Enter an email address or phone number in international format.');
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const code = `VSH-${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  const payload = {
    shopId,
    role: 'staff',
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    expiresAt: Timestamp.fromDate(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
  };
  if (isEmail) payload.email = value.toLowerCase();
  else payload.phone = value;
  await setDoc(doc(store, 'invites', code), payload);
  const output = $('inviteResult');
  if (output) output.textContent = `Share this one-use-to-that-account code with the staff member: ${code} (expires in 7 days).`;
}

window.ShopCloud = {
  scheduleSync,
  createInvite: (identity) => createInvite(identity).catch((error) => {
    const output = $('inviteResult');
    if (output) output.textContent = explain(error);
  }),
  signOut: () => firebaseSignOut(auth),
  get shopId() { return shopId; },
  set shopId(value) { shopId = value; },
  get localKey() { return shopId ? `vishwas_shop_v1_shop_${shopId}` : null; },
  get role() { return shopRole; },
  set role(value) { shopRole = value; },
};

if (!configReady) {
  showSetup();
} else {
  const app = initializeApp(firebaseConfig);
  auth = native
    ? initializeAuth(app, { persistence: indexedDBLocalPersistence })
    : getAuth(app);
  store = getFirestore(app);
  if (native) {
    phoneCodeListener = FirebaseAuthentication.addListener('phoneCodeSent', (event) => {
      phoneVerificationId = event.verificationId;
      showPhoneCode();
      status('SMS code sent. Enter the code to finish signing in.');
    });
    FirebaseAuthentication.addListener('phoneVerificationFailed', (event) => {
      status(event.message || 'Phone verification failed. Try again.', true);
    });
  }
  onAuthStateChanged(auth, async (signedInUser) => {
    if (!signedInUser) {
      user = null;
      shopId = null;
      shopRole = null;
      clearTimeout(syncTimer);
      window.lockShopWorkspace();
      showLogin();
      return;
    }
    document.body.classList.remove('authenticated');
    $('authScreen').hidden = false;
    status('Loading your secure shop…');
    user = signedInUser;
    try {
      await continueSignedInUser(signedInUser);
    } catch (error) {
      document.body.classList.remove('authenticated');
      $('authScreen').hidden = false;
      status(explain(error), true);
      $('authForm').innerHTML = '<button id="retryLoad" type="button">Retry shop access</button><button id="signOutError" class="secondary" type="button">Sign out</button>';
      $('retryLoad').addEventListener('click', run(async () => {
        const profile = await getDoc(doc(store, 'userShops', user.uid));
        if (!profile.exists()) showShopChoices();
        else await readShop(profile.data());
      }));
      $('signOutError').addEventListener('click', run(() => firebaseSignOut(auth)));
    }
  });
}

const signOutButton = document.createElement('button');
signOutButton.className = 'secondary';
signOutButton.textContent = 'Sign out';
signOutButton.addEventListener('click', run(() => firebaseSignOut(auth)));
document.querySelector('.topbar-actions')?.append(signOutButton);
