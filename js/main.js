// ============================================================
// Controle de Veículos — lógica principal
// PWA + Supabase (autenticação, banco e storage de fotos)
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

// ---------- Configuração ----------
if (!SUPABASE_URL.startsWith('http') || SUPABASE_ANON_KEY.startsWith('SUA_')) {
  document.body.innerHTML =
    '<div style="padding:40px;font-family:sans-serif;text-align:center">' +
    '<h2>⚠️ Configuração pendente</h2>' +
    '<p>Edite o arquivo <code>js/config.js</code> e cole a URL e a chave do seu projeto Supabase.</p>' +
    '<p style="color:#64748b;font-size:14px">Veja o <b>README.md</b> para instruções passo a passo.</p>' +
    '</div>';
  throw new Error('Supabase não configurado');
}

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});

const BUCKET = 'fotos-viagens';

// ---------- Estado ----------
const state = {
  user: null,
  vehicles: [],
  openTripsByVehicle: {}, // vehicle_id -> trip (aberta)
  activeTrip: null,
  watchId: null,
  lastSent: null,
  pendingPoints: [],
  wakeLock: null,
  elapsedTimer: null,
  startGeo: null,
  endGeo: null,
  authMode: 'login', // login | signup
};

// ---------- Atalhos ----------
const $ = (sel) => document.querySelector(sel);
const views = { login: $('#view-login'), home: $('#view-home'), history: $('#view-history') };

// ============================================================
// Utilitários
// ============================================================
function uid() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function toast(msg, type = 'info', ms = 3200) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast ' + type;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, ms);
}

function fmtDateTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: '2-digit',
    hour: '2-digit', minute: '2-digit',
  });
}

function fmtTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function fmtDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function fmtKm(n) {
  if (n === null || n === undefined) return '—';
  return Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
}

function fmtDuration(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}min`;
  if (m > 0) return `${m}min`;
  return `${s}s`;
}

function fmtElapsed(ms) {
  const s = Math.floor(ms / 1000);
  const h = String(Math.floor(s / 3600)).padStart(2, '0');
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const sec = String(s % 60).padStart(2, '0');
  return `${h}:${m}:${sec}`;
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function getPosition(timeout = 12000) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('GPS indisponível neste aparelho'));
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(pos.coords),
      (err) => reject(new Error(err.message || 'Não foi possível capturar a localização')),
      { enableHighAccuracy: true, timeout, maximumAge: 0 }
    );
  });
}

// Exige GPS ligado: a foto do painel só é liberada depois que a localização é capturada
async function acquireGeo(kind) {
  const gpsEl = $(`#${kind}-gps`);
  const field = $(`#${kind}-photo`);
  const stateKey = kind === 'start' ? 'startGeo' : 'endGeo';
  state[stateKey] = null;
  field.classList.add('locked');
  gpsEl.className = 'gps-status';
  gpsEl.innerHTML = `${icon('my_location')} Capturando localização…`;
  try {
    const c = await getPosition();
    state[stateKey] = { lat: c.latitude, lng: c.longitude };
    gpsEl.className = 'gps-status ok';
    gpsEl.innerHTML = `${icon('check_circle')} Localização capturada (precisão ~${Math.round(c.accuracy)} m)`;
    field.classList.remove('locked');
  } catch (err) {
    gpsEl.className = 'gps-status err';
    gpsEl.innerHTML = `${icon('location_off')} Ligue o GPS e permita a localização para continuar. <button type="button" class="btn btn-flat" data-retry-gps="${kind}">Tentar novamente</button>`;
  }
}

document.addEventListener('click', (e) => {
  const r = e.target.closest('[data-retry-gps]');
  if (r) acquireGeo(r.dataset.retryGps);
});


async function compressImage(file, maxW = 1280, quality = 0.7) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    bitmap = await loadImageEl(file);
  }
  const scale = Math.min(1, maxW / (bitmap.width || maxW));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((bitmap.width || maxW) * scale));
  canvas.height = Math.max(1, Math.round((bitmap.height || maxW) * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
  if (!blob) throw new Error('Não foi possível processar a foto.');
  return blob;
}

function loadImageEl(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Foto inválida.')); };
    img.src = url;
  });
}

function publicUrl(path) {
  if (!path) return null;
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

// Ícone Material (Google Fonts)
function icon(name, cls = '') {
  return `<span class="material-icons ${cls}">${name}</span>`;
}

// ============================================================
// Navegação entre telas
// ============================================================
function showView(name) {
  Object.entries(views).forEach(([key, el]) => { el.hidden = key !== name; });
  $('#app-header').hidden = name === 'login';
  $('#bottom-nav').hidden = name === 'login';
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === name);
  });
  window.scrollTo(0, 0);
}

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', async () => {
    showView(btn.dataset.view);
    if (btn.dataset.view === 'history') await loadHistory();
    else await refreshHome();
  });
});

// ============================================================
// Modais
// ============================================================
function openModal(id) { $('#' + id).hidden = false; }
function closeModal(id) { $('#' + id).hidden = true; }

// ---------- Câmera ao vivo (sem galeria: evita fraude) ----------
state.photos = { start: null, end: null };
let camStream = null;
let camKind = null;

function stopCamera() {
  if (camStream) camStream.getTracks().forEach((t) => t.stop());
  camStream = null;
  $('#cam-video').srcObject = null;
  closeModal('modal-camera');
}

function resetPhoto(kind) {
  state.photos[kind] = null;
  $(`#${kind}-photo-hint`).textContent = 'Ligue o GPS para liberar a câmera';
}

async function openCamera(kind) {
  const field = $(`#${kind}-photo`);
  if (field.classList.contains('locked')) {
    return toast('Ligue o GPS e permita a localização para tirar a foto do painel.', 'warn');
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return toast('Câmera indisponível. Abra o app pelo endereço https.', 'error');
  }
  try {
    camStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } },
      audio: false,
    });
  } catch {
    return toast('Permita o acesso à câmera para continuar.', 'error');
  }
  camKind = kind;
  $('#cam-video').srcObject = camStream;
  openModal('modal-camera');
}

$('#cam-cancel').addEventListener('click', stopCamera);

$('#cam-shoot').addEventListener('click', () => {
  const v = $('#cam-video');
  if (!v.videoWidth) return toast('Aguarde a câmera abrir.', 'warn');
  const c = document.createElement('canvas');
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  const ctx = c.getContext('2d');
  ctx.drawImage(v, 0, 0);
  const stamp = new Date().toLocaleString('pt-BR');
  ctx.font = `${Math.round(c.height / 28)}px sans-serif`;
  ctx.fillStyle = 'rgba(0,0,0,.6)';
  ctx.fillRect(0, c.height - c.height / 18, c.width, c.height / 18);
  ctx.fillStyle = '#fff';
  ctx.fillText(stamp, 12, c.height - c.height / 60);
  const kind = camKind;
  c.toBlob((blob) => {
    state.photos[kind] = blob;
    $(`#${kind}-photo-hint`).textContent = 'Foto tirada ✓ (toque para refazer)';
    stopCamera();
  }, 'image/jpeg', 0.85);
});

document.querySelectorAll('[data-camera]').forEach((el) => {
  el.addEventListener('click', () => openCamera(el.dataset.camera));
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') openCamera(el.dataset.camera); });
});


document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => btn.closest('.modal').hidden = true);
});
document.querySelectorAll('.modal').forEach((modal) => {
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
});

// Ampliar fotos do detalhe da viagem
document.addEventListener('click', (e) => {
  const img = e.target.closest('img.zoomable');
  if (!img) return;
  const box = $('#lightbox-img');
  box.src = img.src;
  box.alt = img.alt;
  openModal('modal-lightbox');
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal('modal-lightbox');
});

// ============================================================
// Autenticação
// ============================================================
const authForm = $('#auth-form');
const authError = $('#auth-error');

// ---------- Preferência "manter conectado" ----------
const KEEP_KEY = 'cv_keep_connected';
const keepConnected = () => localStorage.getItem(KEEP_KEY) !== '0'; // padrão: ATIVADO

// A caixinha reflete a última preferência salva (padrão: marcada)
$('#keep-connected').checked = keepConnected();

// Salva a preferência ao entrar/sair
function salvarPreferenciaConexao() {
  localStorage.setItem(KEEP_KEY, $('#keep-connected').checked ? '1' : '0');
}

// Ao fechar a página com "manter conectado" DESLIGADO, apaga a sessão guardada
window.addEventListener('pagehide', () => {
  if (keepConnected()) return;
  try {
    const ref = new URL(SUPABASE_URL).hostname.split('.')[0];
    localStorage.removeItem(`sb-${ref}-auth-token`);
  } catch { /* ignore */ }
  supabase.auth.signOut({ scope: 'local' }).catch(() => {});
});

// ---------- Mostrar / ocultar senha ----------
// Funciona em qualquer campo de senha da página (passa o mouse/toque no olhinho)
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.pw-toggle');
  if (!btn) return;
  const input = btn.parentElement.querySelector('input');
  if (!input) return;
  const showing = input.type === 'text';
  input.type = showing ? 'password' : 'text';
  btn.querySelector('.material-icons').textContent = showing ? 'visibility' : 'visibility_off';
  btn.setAttribute('aria-label', showing ? 'Mostrar senha' : 'Ocultar senha');
});

// Mostra o nome do arquivo escolhido no campo de foto

$('#auth-toggle').addEventListener('click', () => {
  state.authMode = state.authMode === 'login' ? 'signup' : 'login';
  const isSignup = state.authMode === 'signup';
  $('#auth-submit').textContent = isSignup ? 'Criar conta' : 'Entrar';
  $('#auth-toggle').textContent = isSignup ? 'Já tenho conta — entrar' : 'Criar conta';
  authError.hidden = true;
});

authForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#auth-email').value.trim();
  const password = $('#auth-password').value;
  salvarPreferenciaConexao();
  const btn = $('#auth-submit');
  btn.disabled = true;
  authError.hidden = true;

  try {
    if (state.authMode === 'signup') {
      const { data, error } = await supabase.auth.signUp({ email, password });
      if (error) throw error;
      if (!data.session) {
        showAuthError('Conta criada! Confirme o e-mail recebido para entrar. (Dica: para simplificar, desative a confirmação de e-mail nas configurações do Supabase.)');
        state.authMode = 'login';
        $('#auth-submit').textContent = 'Entrar';
        $('#auth-toggle').textContent = 'Criar conta';
      } else {
        toast('Conta criada com sucesso!', 'success');
      }
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
  } catch (err) {
    showAuthError(traduzirErroAuth(err.message));
  } finally {
    btn.disabled = false;
  }
});

function showAuthError(msg) {
  authError.textContent = msg;
  authError.hidden = false;
}

function traduzirErroAuth(msg = '') {
  const m = msg.toLowerCase();
  if (m.includes('invalid login')) return 'E-mail ou senha incorretos.';
  if (m.includes('email not confirmed')) return 'E-mail ainda não confirmado. Confira sua caixa de entrada.';
  if (m.includes('already registered')) return 'Este e-mail já está cadastrado. Faça login.';
  if (m.includes('password')) return 'Senha inválida (mínimo de 6 caracteres).';
  return msg || 'Erro ao autenticar. Tente novamente.';
}

supabase.auth.onAuthStateChange((event, session) => {
  if (session) {
    state.user = session.user;
    enterApp();
  } else {
    state.user = null;
    stopTracking();
    showView('login');
  }
});

$('#btn-logout').addEventListener('click', async () => {
  if (state.activeTrip) {
    const ok = confirm('Você ainda tem uma viagem em uso. Ao sair, o rastreamento GPS será pausado. Deseja sair mesmo assim?');
    if (!ok) return;
  }
  await supabase.auth.signOut();
});

// ============================================================
// Entrada no app
// ============================================================
async function enterApp() {
  $('#header-email').textContent = state.user.email || '';
  showView('home');
  await refreshHome();
}

async function refreshHome() {
  const box = $('#home-content');
  box.innerHTML = '<div class="loading"><div class="spinner"></div>Carregando…</div>';

  try {
    const [{ data: vehicles, error: errV }, { data: openTrips, error: errT }] = await Promise.all([
      supabase.from('vehicles').select('*').eq('ativo', true).order('placa'),
      supabase.from('trips').select('*').eq('status', 'aberta'),
    ]);
    if (errV) throw errV;
    if (errT) throw errT;

    state.vehicles = vehicles || [];
    state.openTripsByVehicle = {};
    (openTrips || []).forEach((t) => { state.openTripsByVehicle[t.vehicle_id] = t; });

    const mine = (openTrips || []).find((t) => t.user_id === state.user.id);
    state.activeTrip = mine || null;

    if (state.activeTrip) {
      renderActiveTrip();
      startTracking();
      startElapsedTimer();
    } else {
      stopTracking();
      renderVehicleList();
    }
  } catch (err) {
    box.innerHTML = `<div class="empty-state">${icon('error_outline', 'big-icon')}
      Não foi possível carregar os dados.<br><br>
      <button class="btn btn-secondary" onclick="location.reload()">Tentar novamente</button>
      <p style="font-size:12px;margin-top:12px">${escapeHtml(err.message || '')}</p></div>`;
  }
}

// ---------- Lista de veículos ----------
function renderVehicleList() {
  const box = $('#home-content');
  if (!state.vehicles.length) {
    box.innerHTML = `<div class="empty-state">${icon('directions_car', 'big-icon')}
      Nenhum veículo cadastrado.<br><small>Adicione placas no painel do Supabase (tabela <b>vehicles</b>).</small></div>`;
    return;
  }

  const cards = state.vehicles.map((v) => {
    const trip = state.openTripsByVehicle[v.id];
    const busyByOther = trip && trip.user_id !== state.user.id;
    let statusHtml;

    if (busyByOther) {
      statusHtml = `<span class="vehicle-status busy">${icon('lock')} Em uso por ${escapeHtml(trip.user_name || 'outro usuário')} desde ${fmtTime(trip.started_at)}</span>`;
    } else if (trip) {
      statusHtml = `<span class="vehicle-status free">${icon('check_circle')} Sua viagem em andamento</span>`;
    } else {
      statusHtml = `<span class="vehicle-status free">${icon('check_circle')} Livre</span>`;
    }

    const btn = busyByOther
      ? ''
      : `<button class="btn btn-raised btn-primary" data-vehicle-id="${v.id}">Retirar</button>`;

    return `<div class="vehicle-card">
      <div class="vehicle-avatar">${icon('directions_car')}</div>
      <div class="vehicle-info">
        <span class="plate">${escapeHtml(v.placa)}</span>
        <span class="vehicle-desc">${escapeHtml(v.descricao || '')}</span>
      </div>
      ${statusHtml}
      ${btn}
    </div>`;
  }).join('');

  box.innerHTML = `<h2 class="section-title">Veículos disponíveis</h2>${cards}
    <p style="font-size:12px;color:var(--muted);text-align:center;margin-top:14px">
    Ao retirar, registre a hora, a quilometragem e tire uma foto. O GPS do trajeto é gravado enquanto o app estiver aberto.</p>`;

  box.querySelectorAll('[data-vehicle-id]').forEach((btn) => {
    btn.addEventListener('click', () => openStartModal(btn.dataset.vehicleId));
  });
}

// ---------- Viagem ativa ----------
function renderActiveTrip() {
  const t = state.activeTrip;
  const v = state.vehicles.find((x) => x.id === t.vehicle_id) || {};
  const box = $('#home-content');

  box.innerHTML = `<div class="active-card">
    <span class="badge-open">${icon('directions_car')} Em uso</span>
    <span class="plate-big">${escapeHtml(v.placa || '—')}</span>
    <p class="active-desc">${escapeHtml(v.descricao || '')}</p>
    <p class="active-meta">${icon('schedule')} Retirado às ${fmtTime(t.started_at)} em ${fmtDate(t.started_at)}</p>
    <p class="active-meta">${icon('speed')} KM inicial: ${fmtKm(t.start_km)}</p>
    <div class="elapsed" id="active-elapsed">00:00:00</div>
    <div class="elapsed-label">tempo com o veículo</div>
    <div class="gps-live" id="active-gps">${icon('my_location')} Iniciando rastreamento GPS…</div>
    <button class="btn btn-raised btn-danger" id="btn-end-trip">Encerrar viagem</button>
  </div>`;

  $('#btn-end-trip').addEventListener('click', openEndModal);
  updateElapsed();
}

function startElapsedTimer() {
  clearInterval(state.elapsedTimer);
  state.elapsedTimer = setInterval(updateElapsed, 1000);
}

function updateElapsed() {
  const el = $('#active-elapsed');
  if (!el || !state.activeTrip) return;
  el.textContent = fmtElapsed(Date.now() - new Date(state.activeTrip.started_at).getTime());
}

// ============================================================
// Modal de retirada
// ============================================================
async function openStartModal(vehicleId) {
  const v = state.vehicles.find((x) => x.id === vehicleId);
  if (!v) return;

  $('#start-vehicle').innerHTML =
    `<span class="plate">${escapeHtml(v.placa)}</span> &nbsp; ${escapeHtml(v.descricao || '')}`;
  $('#start-km').value = '';
  resetPhoto('start');
  state.startGeo = null;

  openModal('modal-start');
  $('#start-confirm').dataset.vehicleId = vehicleId;
  await acquireGeo('start');
}

$('#start-confirm').addEventListener('click', async () => {
  const btn = $('#start-confirm');
  const vehicleId = btn.dataset.vehicleId;
  const km = parseFloat($('#start-km').value);
  const photo = state.photos.start;

  if (!km || km < 0 || Number.isNaN(km)) return toast('Informe a quilometragem atual.', 'warn');
  if (!state.startGeo) return toast('Ligue o GPS: a localização é obrigatória.', 'warn');
  if (!photo) return toast('Tire a foto do painel (obrigatória).', 'warn');

  btn.disabled = true;
  btn.textContent = 'Registrando…';

  try {
    const tripId = uid();
    const photoPath = `${tripId}/inicio.jpg`;
    const blob = await compressImage(photo);

    const { error: upErr } = await supabase.storage
      .from(BUCKET)
      .upload(photoPath, blob, { contentType: 'image/jpeg', upsert: false });
    if (upErr) throw new Error('Falha ao enviar a foto: ' + upErr.message);

    const { data, error } = await supabase
      .from('trips')
      .insert({
        id: tripId,
        vehicle_id: vehicleId,
        user_id: state.user.id,
        user_name: state.user.email,
        start_km: km,
        start_lat: state.startGeo?.lat ?? null,
        start_lng: state.startGeo?.lng ?? null,
        start_photo_path: photoPath,
        status: 'aberta',
      })
      .select()
      .single();
    if (error) throw error;

    closeModal('modal-start');
    toast('Retirada registrada! Boa viagem.', 'success');
    await refreshHome();
  } catch (err) {
    toast(err.message, 'error', 4500);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Confirmar retirada';
  }
});

// ============================================================
// Modal de devolução
// ============================================================
async function openEndModal() {
  const t = state.activeTrip;
  if (!t) return;
  const v = state.vehicles.find((x) => x.id === t.vehicle_id) || {};

  $('#end-vehicle').innerHTML =
    `<span class="plate">${escapeHtml(v.placa || '—')}</span> &nbsp; Retirado às ${fmtTime(t.started_at)} • KM inicial ${fmtKm(t.start_km)}`;
  $('#end-km').value = '';
  resetPhoto('end');
  state.endGeo = null;

  openModal('modal-end');
  await acquireGeo('end');
}

$('#end-confirm').addEventListener('click', async () => {
  const btn = $('#end-confirm');
  const t = state.activeTrip;
  if (!t) return;

  const km = parseFloat($('#end-km').value);
  const photo = state.photos.end;

  if (!km || km < 0 || Number.isNaN(km)) return toast('Informe a quilometragem final.', 'warn');
  if (!state.endGeo) return toast('Ligue o GPS: a localização é obrigatória.', 'warn');
  if (!photo) return toast('Tire a foto do painel (obrigatória).', 'warn');
  if (km < Number(t.start_km)) {
    const ok = confirm(`A quilometragem final (${fmtKm(km)}) é menor que a inicial (${fmtKm(t.start_km)}). Continuar mesmo assim?`);
    if (!ok) return;
  }

  btn.disabled = true;
  btn.textContent = 'Encerrando…';

  try {
    const photoPath = `${t.id}/fim.jpg`;
    const blob = await compressImage(photo);

    const { error: upErr } = await supabase.storage
      .from(BUCKET)
      .upload(photoPath, blob, { contentType: 'image/jpeg', upsert: false });
    if (upErr) throw new Error('Falha ao enviar a foto: ' + upErr.message);

    // Envia pontos pendentes antes de encerrar
    await flushPendingPoints();

    const { error } = await supabase
      .from('trips')
      .update({
        status: 'encerrada',
        ended_at: new Date().toISOString(),
        end_km: km,
        end_lat: state.endGeo?.lat ?? null,
        end_lng: state.endGeo?.lng ?? null,
        end_photo_path: photoPath,
      })
      .eq('id', t.id);
    if (error) throw error;

    closeModal('modal-end');
    toast('Viagem encerrada com sucesso!', 'success');
    state.activeTrip = null;
    stopTracking();
    clearInterval(state.elapsedTimer);
    await refreshHome();
  } catch (err) {
    toast(err.message, 'error', 4500);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Encerrar viagem';
  }
});

// ============================================================
// Rastreamento GPS do trajeto
// ============================================================
function startTracking() {
  if (state.watchId !== null || !state.activeTrip) return;
  if (!navigator.geolocation) return;

  requestWakeLock();

  state.watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const { latitude: lat, longitude: lng, speed } = pos.coords;
      const now = Date.now();

      // Indicador ao vivo (sempre atualiza)
      const gpsLive = $('#active-gps');
      if (gpsLive) {
        gpsLive.innerHTML = `${icon('my_location')} Trajeto registrado • última posição agora (±${Math.round(pos.coords.accuracy)} m)`;
      }

      // Envio com throttling: a cada 25 m ou 20 s
      const last = state.lastSent;
      if (last) {
        const dist = haversine(last.lat, last.lng, lat, lng);
        if (dist < 25 && now - last.t < 20000) return;
      }
      state.lastSent = { lat, lng, t: now };

      sendPoint({
        trip_id: state.activeTrip.id,
        lat,
        lng,
        speed: speed ?? null,
        recorded_at: new Date().toISOString(),
      });
    },
    (err) => {
      const gpsLive = $('#active-gps');
      if (gpsLive) gpsLive.innerHTML = `${icon('location_off')} GPS: ${err.message}. O rastreamento tentará novamente.`;
    },
    { enableHighAccuracy: true, maximumAge: 5000 }
  );
}

async function sendPoint(point) {
  const { error } = await supabase.from('trip_points').insert(point);
  if (error) {
    state.pendingPoints.push(point);
    if (state.pendingPoints.length > 200) state.pendingPoints.shift();
  }
}

async function flushPendingPoints() {
  if (!state.pendingPoints.length) return;
  const batch = state.pendingPoints.splice(0, state.pendingPoints.length);
  const { error } = await supabase.from('trip_points').insert(batch);
  if (error) state.pendingPoints.push(...batch);
}

// Repete pontos que falharam (ex.: sem internet)
setInterval(flushPendingPoints, 15000);

function stopTracking() {
  if (state.watchId !== null) {
    navigator.geolocation.clearWatch(state.watchId);
    state.watchId = null;
  }
  state.lastSent = null;
  releaseWakeLock();
}

// Mantém a tela acesa enquanto há viagem ativa
async function requestWakeLock() {
  try {
    if (!('wakeLock' in navigator)) return;
    state.wakeLock = await navigator.wakeLock.request('screen');
    state.wakeLock.addEventListener('release', () => { state.wakeLock = null; });
  } catch { /* não suportado */ }
}

function releaseWakeLock() {
  try { state.wakeLock?.release(); } catch { /* ignore */ }
  state.wakeLock = null;
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.activeTrip && !state.wakeLock) {
    requestWakeLock();
    startTracking();
  }
});

// ============================================================
// Histórico
// ============================================================
const HISTORY_PAGE = 30;

// Preenche a lista de placas do filtro (busca os veículos se ainda não foram carregados)
async function fillVehicleFilter() {
  if (!state.vehicles.length) {
    const { data } = await supabase.from('vehicles').select('*').eq('ativo', true).order('placa');
    state.vehicles = data || [];
  }
  const sel = $('#f-vehicle');
  const cur = sel.value;
  sel.innerHTML = '<option value="">Todos os veículos</option>' +
    state.vehicles.map((v) => `<option value="${v.id}">${escapeHtml(v.placa)}${v.descricao ? ' — ' + escapeHtml(v.descricao) : ''}</option>`).join('');
  sel.value = cur;
}
let historyReq = 0;

function historyRange() {
  const date = $('#f-date').value;
  const time = $('#f-time').value;
  if (!date) return null;
  if (time) {
    const t = new Date(`${date}T${time}:00`);
    return { from: t, to: t, exact: true };
  }
  return {
    from: new Date(`${date}T00:00:00`),
    to: new Date(`${date}T23:59:59.999`),
    exact: false,
  };
}

function updateHistoryHint() {
  const hint = $('#f-hint');
  if ($('#f-time').value && !$('#f-date').value) {
    hint.textContent = 'Escolha também a data para filtrar pelo horário.';
  } else if ($('#f-date').value && $('#f-time').value) {
    hint.textContent = 'Mostrando quem estava com o veículo nesse dia e horário.';
  } else if ($('#f-date').value) {
    hint.textContent = 'Mostrando as viagens que aconteceram nesse dia.';
  } else {
    hint.textContent = 'Informe data e horário para ver quem estava com o veículo naquele momento.';
  }
}

// Os filtros são aplicados no banco (qualquer época) e a lista é paginada.
async function loadHistory(append = false) {
  const box = $('#history-content');
  const moreBtn = $('#history-more');
  const req = ++historyReq;
  updateHistoryHint();

  if (!append) {
    state.historyTrips = [];
    box.innerHTML = '<div class="loading"><div class="spinner"></div>Carregando…</div>';
    moreBtn.hidden = true;

    await fillVehicleFilter().catch(() => {});
  } else {
    moreBtn.disabled = true;
    moreBtn.textContent = 'Carregando…';
  }

  try {
    const offset = state.historyTrips.length;
    let q = supabase
      .from('trips')
      .select('*')
      .order('started_at', { ascending: false })
      .range(offset, offset + HISTORY_PAGE - 1);

    const vehicleId = $('#f-vehicle').value;
    if (vehicleId) q = q.eq('vehicle_id', vehicleId);

    const r = historyRange();
    if (r) {
      // viagem em andamento no intervalo: começou antes do fim e terminou depois do início (ou ainda está aberta)
      q = q.lte('started_at', r.to.toISOString())
           .or(`ended_at.is.null,ended_at.gte.${r.from.toISOString()}`);
    }

    const { data, error } = await q;
    if (req !== historyReq) return; // chegou resposta de uma consulta antiga
    if (error) throw error;

    state.historyTrips = state.historyTrips.concat(data || []);
    state.historyHasMore = (data || []).length === HISTORY_PAGE;
    renderHistory();
  } catch (err) {
    if (req !== historyReq) return;
    box.innerHTML = `<div class="empty-state">${icon('error_outline', 'big-icon')}Erro ao carregar histórico.<br><small>${escapeHtml(err.message || '')}</small></div>`;
  } finally {
    moreBtn.disabled = false;
    moreBtn.textContent = 'Carregar mais';
  }
}

function renderHistory() {
  const box = $('#history-content');
  const trips = state.historyTrips || [];
  $('#history-more').hidden = !state.historyHasMore;

  if (!trips.length) {
    const filtered = $('#f-vehicle').value || $('#f-date').value;
    box.innerHTML = `<div class="empty-state">${icon('history', 'big-icon')}${filtered ? 'Nenhuma viagem com esses filtros.' : 'Nenhuma viagem registrada ainda.'}</div>`;
    return;
  }

  const vehicles = Object.fromEntries(state.vehicles.map((v) => [v.id, v]));

  box.innerHTML = trips.map((t) => {
    const v = vehicles[t.vehicle_id] || {};
    const kmDelta = t.end_km !== null && t.end_km !== undefined
      ? ` • ${fmtKm(Number(t.end_km) - Number(t.start_km))} km rodados`
      : '';
    const status = t.status === 'aberta' ? 'aberta' : 'encerrada';
    const statusLabel = t.status === 'aberta' ? 'Em uso' : 'Encerrada';

    return `<button class="trip-item" data-trip-id="${t.id}">
      <div class="trip-avatar">${icon('directions_car')}</div>
      <div class="trip-body">
        <div class="trip-row">
          <span class="plate">${escapeHtml(v.placa || '—')}</span>
          <span class="badge ${status}">${statusLabel}</span>
        </div>
        <div class="trip-user">${icon('person')} ${escapeHtml(t.user_name || '—')}</div>
        <div class="trip-times">
          ${icon('schedule')} ${fmtDateTime(t.started_at)} → ${t.ended_at ? fmtDateTime(t.ended_at) : 'em andamento'}
        </div>
        <div class="trip-times">
          ${icon('speed')} ${fmtKm(t.start_km)} → ${fmtKm(t.end_km)} km${kmDelta}
        </div>
      </div>
    </button>`;
  }).join('');

  box.querySelectorAll('[data-trip-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const trip = trips.find((t) => t.id === btn.dataset.tripId);
      openTripDetail(trip);
    });
  });
}

['f-vehicle', 'f-date', 'f-time'].forEach((id) => $('#' + id).addEventListener('change', () => {
  // horário sem data não filtra nada: espera a data
  if (id === 'f-time' && !$('#f-date').value) return updateHistoryHint();
  loadHistory();
}));
$('#f-clear').addEventListener('click', () => {
  $('#f-vehicle').value = '';
  $('#f-date').value = '';
  $('#f-time').value = '';
  loadHistory();
});
$('#history-more').addEventListener('click', () => loadHistory(true));

// ============================================================
// Detalhe da viagem (mapa + fotos)
// ============================================================
let detailMap = null;

async function openTripDetail(t) {
  if (!t) return;
  const vehicles = Object.fromEntries(state.vehicles.map((v) => [v.id, v]));
  const v = vehicles[t.vehicle_id] || {};

  $('#detail-title').textContent = `${v.placa || 'Viagem'} — ${fmtDate(t.started_at)}`;

  const kmDelta = t.end_km !== null && t.end_km !== undefined
    ? fmtKm(Number(t.end_km) - Number(t.start_km)) + ' km'
    : '—';

  $('#detail-info').innerHTML = `
    <div class="detail-cell"><span class="k">Responsável</span><span class="v">${escapeHtml(t.user_name || '—')}</span></div>
    <div class="detail-cell"><span class="k">Status</span><span class="v">${t.status === 'aberta' ? 'Em uso' : 'Encerrada'}</span></div>
    <div class="detail-cell"><span class="k">Retirada</span><span class="v">${fmtDateTime(t.started_at)}</span></div>
    <div class="detail-cell"><span class="k">Devolução</span><span class="v">${t.ended_at ? fmtDateTime(t.ended_at) : '—'}</span></div>
    <div class="detail-cell"><span class="k">KM inicial</span><span class="v">${fmtKm(t.start_km)}</span></div>
    <div class="detail-cell"><span class="k">KM final</span><span class="v">${fmtKm(t.end_km)}</span></div>
    <div class="detail-cell"><span class="k">Distância</span><span class="v">${kmDelta}</span></div>
    <div class="detail-cell"><span class="k">Duração</span><span class="v">${t.ended_at ? fmtDuration(new Date(t.ended_at) - new Date(t.started_at)) : 'em andamento'}</span></div>
  `;

  const startPhoto = publicUrl(t.start_photo_path);
  const endPhoto = publicUrl(t.end_photo_path);
  $('#detail-photos').innerHTML = `
    <div class="photo-box">
      ${startPhoto ? `<img class="zoomable" src="${startPhoto}" alt="Foto da retirada" loading="lazy">` : '<div class="none">sem foto</div>'}
      <div class="cap">Foto da retirada</div>
    </div>
    <div class="photo-box">
      ${endPhoto ? `<img class="zoomable" src="${endPhoto}" alt="Foto da devolução" loading="lazy">` : '<div class="none">sem foto</div>'}
      <div class="cap">Foto da devolução</div>
    </div>
  `;

  openModal('modal-detail');

  // Carrega os pontos do trajeto
  let points = [];
  try {
    const { data } = await supabase
      .from('trip_points')
      .select('lat, lng, recorded_at')
      .eq('trip_id', t.id)
      .order('recorded_at', { ascending: true });
    points = data || [];
  } catch { /* segue sem trajeto */ }

  setTimeout(() => renderMap(t, points), 60);
}

function renderMap(t, points) {
  const el = $('#detail-map');
  if (!el) return;

  if (detailMap) { detailMap.remove(); detailMap = null; }

  const start = t.start_lat != null ? [t.start_lat, t.start_lng] : null;
  const end = t.end_lat != null ? [t.end_lat, t.end_lng] : null;
  const path = points.map((p) => [p.lat, p.lng]);

  const first = path[0] || start || end;
  if (!first) {
    el.innerHTML = '<div class="none" style="display:flex;height:100%;align-items:center;justify-content:center;color:#64748b;font-size:13px">Sem localização registrada para esta viagem.</div>';
    return;
  }

  detailMap = L.map('detail-map', { zoomControl: true }).setView(first, 15);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap',
  }).addTo(detailMap);

  if (path.length > 1) {
    L.polyline(path, { color: '#2196F3', weight: 5, opacity: 0.85 }).addTo(detailMap);
    detailMap.fitBounds(L.latLngBounds(path), { padding: [24, 24] });
  }

  if (start) {
    L.circleMarker(start, { radius: 9, color: '#4CAF50', fillColor: '#4CAF50', fillOpacity: 1 })
      .addTo(detailMap).bindPopup('<b>Retirada</b>');
  }
  if (end) {
    L.circleMarker(end, { radius: 9, color: '#F44336', fillColor: '#F44336', fillOpacity: 1 })
      .addTo(detailMap).bindPopup('<b>Devolução</b>');
  }

  setTimeout(() => detailMap?.invalidateSize(), 200);
}

// ============================================================
// Inicialização
// ============================================================
async function init() {
  const { data: { session } } = await supabase.auth.getSession();
  if (session) {
    state.user = session.user;
    $('#header-email').textContent = state.user.email || '';
    showView('home');
    await refreshHome();
  } else {
    showView('login');
  }

  // Registro do Service Worker (PWA)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* opcional */ });
  }
}

init();
