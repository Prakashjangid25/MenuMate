import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  FiClock, 
  FiCheckCircle, 
  FiVolume2, 
  FiVolumeX, 
  FiPlay, 
  FiChevronLeft,
  FiShoppingBag,
  FiBell,
  FiCheck,
  FiCoffee
} from 'react-icons/fi';
import { updateOrderStatus, getRestaurants } from '../dbService.js';
import { db } from '../firebase.js';
import { collection, query, getDocs, getDoc, doc, updateDoc, where, limit, orderBy, onSnapshot } from 'firebase/firestore';

const ACTIVE_STATUSES = ['pending', 'accepted', 'preparing', 'ready', 'served'];
const newestFirst = (a, b) => new Date(b.createdAt) - new Date(a.createdAt);
const readOrder = snap => ({ ...snap.data(), id: snap.id });

function matchesSession(snapshot, session) {
  const access = snapshot.data();
  return access?.status === 'active' && access.accessKey === session.accessKey && access.pin === session.pin;
}

// Only the clocks change each second. Keep the order cards and controls mounted.
function OrderAge({ createdAt }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const start = createdAt ? Date.parse(createdAt) : NaN;
  if (!Number.isFinite(start)) return '—';
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') + ' min';
}

export default function KitchenPanel() {
  const navigate = useNavigate();

  const [selectedRestId, setSelectedRestId] = useState('');
  const [currentRest, setCurrentRest] = useState(null);
  
  const [orders, setOrders] = useState([]);
  const [completedOrders, setCompletedOrders] = useState([]);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const soundRef = useRef(true);
  const [syncError, setSyncError] = useState('');
  const [notification, setNotification] = useState('');

  // Authentication & session state
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [currentSession, setCurrentSession] = useState(null);
  const [sessionChecking, setSessionChecking] = useState(true);

  // Form states
  const [accessKeyInput, setAccessKeyInput] = useState('');
  const [pinInput, setPINInput] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  // Verify both documents in parallel before showing an existing session.
  useEffect(() => {
    let cancelled = false;
    async function restore() {
      try {
        const session = JSON.parse(localStorage.getItem('kds_session'));
        if (!session) return;
        const restaurant = doc(db, 'restaurants', session.restaurantId);
        const [rest, access] = await Promise.all([
          getDoc(restaurant),
          getDoc(doc(restaurant, 'kitchenAccess', session.kitchenAccessId))
        ]);
        if (cancelled) return;
        if (rest.exists() && rest.data().status !== 'suspended' && matchesSession(access, session)) {
          setCurrentRest(rest.data());
          setCurrentSession(session);
          setSelectedRestId(session.restaurantId);
          setIsAuthenticated(true);
        } else {
          localStorage.removeItem('kds_session');
        }
      } catch (err) {
        console.warn('Session verification failed:', err);
      } finally {
        if (!cancelled) setSessionChecking(false);
      }
    }
    restore();
    return () => { cancelled = true; };
  }, []);

  const handleLogout = React.useCallback(() => {
    localStorage.removeItem('kds_session');
    setIsAuthenticated(false);
    setCurrentSession(null);
    setCurrentRest(null);
    setSelectedRestId('');
    setOrders([]);
    setCompletedOrders([]);
    setNotification('');
    setSyncError('');
  }, []);

  // Access changes are independent from the order stream. A slow access read
  // must never hold up an incoming ticket on a verified terminal.
  useEffect(() => {
    if (!currentSession) return;
    const rest = doc(db, 'restaurants', currentSession.restaurantId);
    const access = doc(rest, 'kitchenAccess', currentSession.kitchenAccessId);
    const stopRest = onSnapshot(rest, snap => {
      if (!snap.exists() || snap.data().status === 'suspended') handleLogout();
      else setCurrentRest(snap.data());
    }, handleLogout);
    const stopAccess = onSnapshot(access, snap => {
      if (!matchesSession(snap, currentSession)) handleLogout();
    }, handleLogout);
    return () => { stopRest(); stopAccess(); };
  }, [currentSession, handleLogout]);

  useEffect(() => {
    if (!selectedRestId || !isAuthenticated) return;
    const tickets = collection(db, 'restaurants', selectedRestId, 'orders');
    let previousIds = null;
    let alertTimer;
    const stopActive = onSnapshot(
      query(tickets, where('status', 'in', ACTIVE_STATUSES)),
      { includeMetadataChanges: true },
      snapshot => {
        // A partial cache is useful for display, but is not a baseline for alerts.
        if (!snapshot.docChanges().length && previousIds !== null) return;
        const active = snapshot.docs.map(readOrder).sort(newestFirst);
        setOrders(active);
        if (previousIds === null && snapshot.metadata.fromCache) return;
        if (previousIds && active.some(order =>
          !previousIds.has(order.id) && (order.status === 'pending' || order.status === 'accepted')
        )) {
          if (soundRef.current) triggerChime();
          setNotification('🔔 Alert: New incoming order submitted!');
          clearTimeout(alertTimer);
          alertTimer = setTimeout(() => setNotification(''), 4000);
        }
        previousIds = new Set(active.map(order => order.id));
      },
      err => {
        console.error('Kitchen order stream:', err);
        setSyncError('Live orders unavailable. Refresh to reconnect.');
      }
    );

    // Completed history must not block the active queue. Older deployments
    // without the composite index can still display the latest eight tickets.
    const completed = query(tickets, where('status', '==', 'completed'));
    const historyError = err => {
      console.error('Kitchen history:', err);
      setSyncError('Completed order history unavailable.');
    };
    let stopCompleted = onSnapshot(
      query(completed, orderBy('createdAt', 'desc'), limit(8)),
      snap => setCompletedOrders(snap.docs.map(readOrder)),
      err => {
        if (err.code !== 'failed-precondition') return historyError(err);
        stopCompleted = onSnapshot(completed, snap => {
          setCompletedOrders(snap.docs.map(readOrder).sort(newestFirst).slice(0, 8));
        }, historyError);
      }
    );
    return () => {
      stopActive();
      stopCompleted();
      clearTimeout(alertTimer);
    };
  }, [selectedRestId, isAuthenticated]);

  const triggerChime = () => {
    try {
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gainNode = audioCtx.createGain();
      osc.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      osc.frequency.setValueAtTime(587.33, audioCtx.currentTime); // D5 note
      gainNode.gain.setValueAtTime(0.3, audioCtx.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 1);
      osc.onended = () => audioCtx.close();
      osc.start();
      osc.stop(audioCtx.currentTime + 1);
    } catch (e) {
      console.warn("Audio Context blocked by browser safety standard.", e);
    }
  };

  const handleUpdateStatus = async (orderId, nextStatus) => {
    try {
      await updateOrderStatus(selectedRestId, orderId, nextStatus);
    } catch (err) {
      console.error('Failed to update order status:', err);
      alert('Failed to update order status. Please try again.');
    }
  };

  // Filter orders by categories
  const preparingOrders = orders.filter(o => o.status === 'preparing' || o.status === 'accepted');
  const readyOrders = orders.filter(o => o.status === 'ready' || o.status === 'served');
  const pendingOrders = orders.filter(o => o.status === 'pending');

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    setLoginLoading(true);

    try {
      const keyToSearch = accessKeyInput.trim();
      const pinToSearch = pinInput.trim();

      const allRestaurants = await getRestaurants();

      let matchedRestaurant = null;
      let matchedAccess = null;

      // Bound parallel reads and only fetch matching keys per restaurant.
      for (let i = 0; i < allRestaurants.length && !matchedAccess; i += 5) {
        const results = await Promise.all(allRestaurants.slice(i, i + 5).map(async rest => {
          const keys = collection(db, 'restaurants', rest.id, 'kitchenAccess');
          const result = await getDocs(query(keys, where('accessKey', '==', keyToSearch)));
          const match = result.docs.find(item => item.data().pin === pinToSearch);
          return match && { rest, access: { ...match.data(), id: match.id } };
        }));
        const found = results.find(Boolean);
        if (found) {
          matchedRestaurant = found.rest;
          matchedAccess = found.access;
        }
      }

      if (!matchedAccess) {
        setLoginError("Invalid Kitchen Access Key or PIN. Please check and try again.");
        setLoginLoading(false);
        return;
      }

      if (matchedRestaurant && matchedRestaurant.status === 'suspended') {
        setLoginError("This restaurant's subscription has been suspended by the administrator.");
        setLoginLoading(false);
        return;
      }

      if (matchedAccess.status !== 'active') {
        setLoginError("This Kitchen Access Screen has been disabled by the administrator.");
        setLoginLoading(false);
        return;
      }

      // Update last used timestamp in Firestore
      const docRef = doc(db, "restaurants", matchedRestaurant.id, "kitchenAccess", matchedAccess.id);
      await updateDoc(docRef, {
        lastUsed: new Date().toISOString()
      });

      const sessionData = {
        restaurantId: matchedRestaurant.id,
        restaurantName: matchedRestaurant.name,
        kitchenAccessId: matchedAccess.id,
        kitchenName: matchedAccess.kitchenName,
        accessKey: matchedAccess.accessKey,
        pin: matchedAccess.pin
      };
      localStorage.setItem('kds_session', JSON.stringify(sessionData));

      setCurrentSession(sessionData);
      setSelectedRestId(matchedRestaurant.id);
      setCurrentRest(matchedRestaurant);
      setIsAuthenticated(true);
    } catch (err) {
      console.error("Login error:", err);
      setLoginError("An error occurred during verification. Please try again.");
    } finally {
      setLoginLoading(false);
    }
  };

  if (sessionChecking) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 font-sans flex items-center justify-center">
        <div className="text-center space-y-4">
          <div className="w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-400">Verifying secure kitchen terminal session...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 font-sans flex items-center justify-center p-4 relative overflow-hidden">
        {/* Background glow effects */}
        <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] rounded-full bg-blue-500/5 blur-[120px] pointer-events-none" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[50%] h-[50%] rounded-full bg-teal-500/5 blur-[120px] pointer-events-none" />

        <div className="w-full max-w-md p-8 rounded-3xl border border-slate-800 bg-slate-900 shadow-2xl z-10 space-y-6">
          <div className="text-center space-y-2">
            <div className="inline-flex p-3 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-blue-400 text-2xl mb-2">
              <FiCoffee />
            </div>
            <h2 className="text-2xl font-bold font-display tracking-tight text-white">Kitchen Display System</h2>
            <p className="text-xs text-slate-400 leading-relaxed max-w-xs mx-auto">
              Please enter your Kitchen Access Key and PIN to securely link this terminal screen to your kitchen station.
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Kitchen Access Key</label>
              <input 
                type="text" 
                required
                placeholder="e.g. KDS-ABC123"
                value={accessKeyInput}
                onChange={(e) => setAccessKeyInput(e.target.value.toUpperCase())}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-blue-500 font-mono"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Kitchen PIN</label>
              <input 
                type="password" 
                required
                placeholder="••••"
                maxLength={6}
                value={pinInput}
                onChange={(e) => setPINInput(e.target.value.replace(/\D/g, ''))}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-blue-500 font-mono tracking-widest"
              />
            </div>

            {loginError && (
              <p className="text-xs text-red-500 font-semibold bg-red-500/10 border border-red-500/20 p-3 rounded-lg flex items-center gap-1.5 animate-pulse">
                ⚠️ {loginError}
              </p>
            )}

            <button 
              type="submit"
              disabled={loginLoading}
              className="w-full bg-blue-600 hover:bg-blue-700 active:bg-blue-700 text-white font-bold py-3.5 rounded-xl text-sm transition-all cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {loginLoading ? (
                <>
                  <div className="w-4 h-4 border-2 border-slate-950 border-t-transparent rounded-full animate-spin" />
                  <span>Verifying Terminal...</span>
                </>
              ) : (
                'Secure Access Station'
              )}
            </button>
          </form>

          <div className="text-center">
            <button 
              onClick={() => navigate('/')} 
              className="text-xs text-slate-400 hover:text-slate-300 font-medium transition-colors"
            >
              ← Back to Platform Landing
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans flex flex-col">
      
      {/* Top Navigation */}
      <header className="bg-slate-900 border-b border-slate-800 px-6 py-4 flex flex-col sm:flex-row justify-between items-center gap-4 shrink-0">
        <div className="flex items-center gap-4">
          <button 
            onClick={() => navigate('/')} 
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-colors cursor-pointer"
            title="Return to Launchpad"
          >
            <FiChevronLeft className="text-xl" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold font-display tracking-tight text-white">Kitchen Display System (KDS)</h1>
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-2 text-xs text-slate-400">
              <span className="bg-slate-800 text-slate-300 px-2.5 py-1 rounded border border-slate-700 font-bold uppercase tracking-wider">
                🏪 {currentRest?.name || 'Loading...'}
              </span>
              <span className="bg-slate-800 text-blue-400 px-2.5 py-1 rounded border border-slate-700 font-bold uppercase tracking-wider">
                🍳 {currentSession?.kitchenName || 'Kitchen'}
              </span>
            </div>
          </div>
        </div>

        {/* Action controllers */}
        <div className="flex items-center gap-3">
          {notification && (
            <div className="text-xs bg-blue-500/10 border border-blue-500/30 text-blue-400 px-3 py-1.5 rounded-xl font-medium animate-bounce flex items-center gap-1.5">
              <FiBell />
              {notification}
            </div>
          )}

          <button 
            onClick={() => {
              soundRef.current = !soundEnabled;
              setSoundEnabled(!soundEnabled);
              if (!soundEnabled) triggerChime();
            }}
            className={`p-2 rounded-lg border text-sm font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
              soundEnabled 
                ? 'bg-blue-500/10 text-blue-400 border-blue-500/20'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
          >
            {soundEnabled ? <FiVolume2 className="text-base" /> : <FiVolumeX className="text-base" />}
            <span>{soundEnabled ? 'Chime Active' : 'Chime Off'}</span>
          </button>

          <button 
            onClick={handleLogout}
            className="p-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 text-sm font-semibold transition-all flex items-center gap-1.5 cursor-pointer"
          >
            Log Out Screen
          </button>
        </div>
      </header>

      {/* Main Kanban Content Area */}
      <main className="flex-1 p-6 overflow-x-auto select-none">
        
        {syncError && <p role="alert" className="mb-4 text-sm text-amber-300">{syncError}</p>}
        {/* Incoming queue banner if pending exist */}
        {pendingOrders.length > 0 && (
          <div className="bg-blue-600 text-white px-6 py-3 rounded-2xl mb-8 flex justify-between items-center shadow-lg">
            <div className="flex items-center gap-3">
              <span className="p-1.5 bg-slate-950 text-blue-400 rounded-full text-sm animate-pulse"><FiBell /></span>
              <p className="text-sm font-extrabold tracking-tight">
                Pending Approval Queue: {pendingOrders.length} customer {pendingOrders.length === 1 ? 'order' : 'orders'} waiting for staff to cook!
              </p>
            </div>
            <div className="flex gap-2">
              {pendingOrders.map(order => (
                <button 
                  key={order.id}
                  onClick={() => handleUpdateStatus(order.id, 'preparing')}
                  className="px-3 py-1 bg-slate-950 hover:bg-slate-900 text-white rounded-lg text-xs font-bold transition-all cursor-pointer"
                >
                  Cook {order.tableName || 'Table'}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 min-h-[500px]">
          
          {/* COLUMN 1: PREPARING (UNDER COOKING) */}
          <div className="rounded-2xl bg-slate-900/40 border border-slate-800 p-4 flex flex-col h-full">
            <div className="flex justify-between items-center pb-3 border-b border-slate-800 mb-4">
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-sky-500" />
                <h3 className="font-bold text-white text-base">Preparing / Cooking</h3>
              </div>
              <span className="bg-sky-500/10 text-sky-400 font-mono text-xs font-bold px-2 py-0.5 rounded-full">
                {preparingOrders.length}
              </span>
            </div>

            <div className="space-y-4 flex-1 overflow-y-auto max-h-[600px] pr-1">
              {preparingOrders.map(order => (
                <div key={order.id} className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-4 shadow hover:border-sky-500/50 transition-colors animate-fade-in">
                  
                  {/* Card Header details */}
                  <div className="flex justify-between items-start">
                    <div>
                      <h4 className="text-lg font-bold font-display text-white">{order.tableName || 'Table'}</h4>
                      <p className="text-[10px] text-slate-400 font-mono">Order: #{order.id}</p>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] text-sky-400 font-mono flex items-center gap-1 bg-sky-500/10 px-2 py-0.5 rounded-full font-bold uppercase">
                        <FiClock className="animate-spin" style={{ animationDuration: '8s' }} />
                        <OrderAge createdAt={order.createdAt} />
                      </span>
                    </div>
                  </div>

                  {/* Cooking Items list */}
                  <div className="space-y-1.5 border-t border-b border-slate-800/60 py-2 text-sm text-slate-200">
                    {order.items.map((it, idx) => (
                      <div key={idx} className="flex justify-between font-medium">
                        <span>{it.name}</span>
                        <span className="font-bold text-sky-400 font-mono bg-sky-500/10 px-1.5 rounded">x{it.quantity}</span>
                      </div>
                    ))}
                  </div>

                  {/* Customer Notes */}
                  {order.notes && (
                    <div className="p-2.5 rounded bg-amber-500/5 border border-amber-500/10 text-amber-400 text-xs font-light">
                      <span className="font-bold block text-[10px] uppercase tracking-wider mb-0.5">Chef Instruction:</span>
                      "{order.notes}"
                    </div>
                  )}

                  {/* Actions */}
                  <button 
                    onClick={() => handleUpdateStatus(order.id, 'ready')}
                    className="w-full py-2 bg-blue-600 hover:bg-blue-700 active:bg-sky-700 text-white font-bold text-xs rounded-lg transition-all flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <FiCheck /> Mark Food Ready
                  </button>

                </div>
              ))}
              {preparingOrders.length === 0 && (
                <div className="text-center py-12 text-slate-400 text-xs font-light flex flex-col items-center gap-2">
                  <FiCoffee className="text-2xl text-slate-600" />
                  <span>No dishes are currently cooking in the kitchen.</span>
                </div>
              )}
            </div>
          </div>

          {/* COLUMN 2: READY FOR SERVER DISPATCH */}
          <div className="rounded-2xl bg-slate-900/40 border border-slate-800 p-4 flex flex-col h-full">
            <div className="flex justify-between items-center pb-3 border-b border-slate-800 mb-4">
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-teal-500" />
                <h3 className="font-bold text-white text-base">Ready (Awaiting Server)</h3>
              </div>
              <span className="bg-teal-500/10 text-teal-400 font-mono text-xs font-bold px-2 py-0.5 rounded-full">
                {readyOrders.length}
              </span>
            </div>

            <div className="space-y-4 flex-1 overflow-y-auto max-h-[600px] pr-1">
              {readyOrders.map(order => (
                <div key={order.id} className="p-4 rounded-xl bg-slate-900 border border-slate-800 space-y-4 shadow hover:border-teal-500/50 transition-colors animate-fade-in">
                  
                  {/* Card Header */}
                  <div className="flex justify-between items-start">
                    <div>
                      <h4 className="text-lg font-bold font-display text-white">{order.tableName || 'Table'}</h4>
                      <p className="text-[10px] text-slate-400 font-mono">Order: #{order.id}</p>
                    </div>
                    <span className="text-[10px] bg-teal-500/10 text-teal-400 border border-teal-500/20 px-2 py-0.5 rounded font-bold uppercase">
                      Ready to Serve
                    </span>
                  </div>

                  {/* Ordered Items list */}
                  <div className="space-y-1.5 border-t border-b border-slate-800/60 py-2 text-sm text-slate-200">
                    {order.items.map((it, idx) => (
                      <div key={idx} className="flex justify-between font-medium">
                        <span>{it.name}</span>
                        <span className="font-bold text-teal-400 font-mono bg-teal-500/10 px-1.5 rounded">x{it.quantity}</span>
                      </div>
                    ))}
                  </div>

                  <button 
                    onClick={() => handleUpdateStatus(order.id, 'completed')}
                    className="w-full py-2 bg-teal-600 hover:bg-teal-700 active:bg-teal-700 text-white font-bold text-xs rounded-lg transition-all flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <FiCheckCircle /> Serve & Close Ticket
                  </button>

                </div>
              ))}
              {readyOrders.length === 0 && (
                <div className="text-center py-12 text-slate-400 text-xs font-light flex flex-col items-center gap-2">
                  <FiCheck className="text-2xl text-slate-600" />
                  <span>No completed dishes are waiting for pickup.</span>
                </div>
              )}
            </div>
          </div>

          {/* COLUMN 3: COMPLETED INVOICES */}
          <div className="rounded-2xl bg-slate-900/40 border border-slate-800 p-4 flex flex-col h-full">
            <div className="flex justify-between items-center pb-3 border-b border-slate-800 mb-4">
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-emerald-500" />
                <h3 className="font-bold text-white text-base">Completed Tickets</h3>
              </div>
              <span className="bg-emerald-500/10 text-emerald-400 font-mono text-xs font-bold px-2 py-0.5 rounded-full">
                {completedOrders.length}
              </span>
            </div>

            <div className="space-y-4 flex-1 overflow-y-auto max-h-[600px] pr-1">
              {completedOrders.map(order => (
                <div key={order.id} className="p-4 rounded-xl bg-slate-900/50 border border-slate-800/80 text-slate-400 space-y-3 animate-fade-in">
                  
                  <div className="flex justify-between items-center">
                    <div>
                      <h4 className="font-bold font-display text-slate-300">{order.tableName || 'Table'}</h4>
                      <p className="text-[9px] text-slate-600 font-mono">Invoice: #{order.id}</p>
                    </div>
                    <span className="text-[10px] text-emerald-400 bg-emerald-500/5 border border-emerald-500/10 px-2 py-0.5 rounded uppercase font-bold">
                      Completed
                    </span>
                  </div>

                  <div className="space-y-1 text-xs text-slate-400 border-t border-slate-800/40 pt-2">
                    {order.items.map((it, idx) => (
                      <div key={idx} className="flex justify-between">
                        <span>{it.name}</span>
                        <span>x{it.quantity}</span>
                      </div>
                    ))}
                  </div>

                </div>
              ))}
              {completedOrders.length === 0 && (
                <div className="text-center py-12 text-slate-400 text-xs font-light">
                  No tickets have been closed in this session.
                </div>
              )}
            </div>
          </div>

        </div>

      </main>

    </div>
  );
}
