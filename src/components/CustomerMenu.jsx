import { imageFallback } from '../utils/imageFallback.js';
import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { 
  FiSearch, 
  FiShoppingBag, 
  FiX, 
  FiPlus, 
  FiMinus, 
  FiTag, 
  FiClock, 
  FiCompass, 
  FiCheckCircle, 
  FiMapPin, 
  FiChevronRight,
  FiArrowRight,
  FiMessageSquare,
  FiCheck
} from 'react-icons/fi';
import { loadMenu, getOrder, createOrder, updateOrderPayment } from '../lib/customerService.js';
import QrImage from './QrImage.jsx';
import { isPayuConfigured, startPayuRedirect, verifyPayuResponse, parsePayuReturn, getPayuEnv } from '../lib/payu.js';

// Remap only the previous built-in presets. Keep custom restaurant branding.
function menuHeaderColor(color) {
  switch (color?.toLowerCase()) {
    case '#10b981': return '#123b63';
    case '#f43f5e': return '#09695f';
    default: return color || '#123b63';
  }
}

export default function CustomerMenu() {
  const [searchParams] = useSearchParams();
  const restId = searchParams.get('r') || '';
  const tableId = searchParams.get('t') || '';
  return <TableMenu key={JSON.stringify([restId, tableId])} {...{ searchParams, restId, tableId }} />;
}

function TableMenu({ searchParams, restId, tableId }) {
  const [tableData, setTableData] = useState(null);

  const [restaurant, setRestaurant] = useState(null);
  const [categories, setCategories] = useState([]);
  const [products, setProducts] = useState([]);
  const [coupons, setCoupons] = useState([]);
  
  const [activeCategory, setActiveCategory] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [cart, setCart] = useState([]);
  const [showCart, setShowCart] = useState(false);

  // Coupon promo state
  const [promoCode, setPromoCode] = useState('');
  const [activeCoupon, setActiveCoupon] = useState(null);
  const [promoError, setPromoError] = useState('');
  const [specialInstructions, setSpecialInstructions] = useState('');

  // Active Order Tracking States
  const [placedOrder, setPlacedOrder] = useState(null);
  const [loading, setLoading] = useState(true);

  // YouPI PG (self-hosted UPI gateway) config
  const youpiGatewayUrl = import.meta.env.VITE_YOUPI_GATEWAY_URL;
  const youpiPublicKey = import.meta.env.VITE_YOUPI_PUBLIC_KEY;
  const youpiEnabled = !!(youpiGatewayUrl && youpiPublicKey);

  // PayU UPI gateway (UPI-only flow) — feature flag disabled by default (manual UPI active)
  const payuEnabled = import.meta.env.VITE_PAYU_ENABLED === 'true';
  const [restPayu, setRestPayu] = useState(null); // per-restaurant PayU creds {key,salt,env}
  const payuConfigured = payuEnabled && isPayuConfigured(restPayu || {});
  const [payuState, setPayuState] = useState(null); // 'processing' | 'failed' | null

  // Payment method selection (Cash / UPI)
  const [paymentMethod, setPaymentMethod] = useState('cash'); // 'cash' | 'upi'
  const [showUpiModal, setShowUpiModal] = useState(false);
  const [pendingUpiOrder, setPendingUpiOrder] = useState(null);
  const [upiTrx, setUpiTrx] = useState({ utr: '' });

  // Subscribe only to this table's current ticket, including on refresh.
  const lastOrderKey = 'MenuMate_lastOrder_' + restId + '_' + tableId;
  const cartKey = 'MenuMate_cart_' + restId + '_' + tableId;
  const [savedId, setSavedId] = useState(() => {
    try { return localStorage.getItem(lastOrderKey); } catch { return null; }
  });
  const [restoring, setRestoring] = useState(Boolean(savedId));
  const [trackingError, setTrackingError] = useState(false);
  const trackingId = placedOrder?.id || savedId;
  useEffect(() => {
    if (!trackingId || !restId) return;
    setTrackingError(false);
    let cancelled = false;
    let stop;
    const failed = err => {
      if (cancelled) return;
      console.error('Live order tracking unavailable:', err);
      setTrackingError(true);
      setRestoring(false);
    };
    import('../lib/orderTracker.js').then(({ watchOrder }) => {
      if (cancelled) return;
      stop = watchOrder(restId, trackingId, order => {
        if (cancelled) return;
        setRestoring(false);
        if (order === undefined) return;
        setPlacedOrder(order);
        if (!order) {
          setSavedId(null);
          try { localStorage.removeItem(lastOrderKey); } catch { /* optional storage */ }
        }
      }, failed);
    }).catch(failed);
    return () => { cancelled = true; stop?.(); };
  }, [restId, trackingId, lastOrderKey]);

  const rememberOrder = id => {
    try { localStorage.setItem(lastOrderKey, id); } catch { /* optional storage */ }
  };

  // ── Cart persistence (survives refresh) ──────────
  // Restore the saved cart once products are loaded, re-mapping onto current
  // product data, using current prices and dropping unavailable/deleted items.
  useEffect(() => {
    if (!restaurant || !products.length) return;
    let restored = null;
    try {
      const raw = localStorage.getItem(cartKey);
      if (raw) restored = JSON.parse(raw);
    } catch { /* storage errors ignored */ }
    if (!Array.isArray(restored) || restored.length === 0) return;
    const next = restored
      .map(savedItem => {
        const prod = products.find(p => p.id === savedItem.id);
        if (!prod || prod.isAvailable === false) return null;
        return {
          ...savedItem,
          name: prod.name,
          price: Number(prod.price),
          description: prod.description || '',
          imageUrl: prod.imageUrl || '',
          isAvailable: true,
          isSpecial: !!prod.isSpecial,
          isPopular: !!prod.isPopular,
          categoryId: prod.categoryId,
        };
      })
      .filter(Boolean);
    if (next.length > 0) setCart(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurant, products]);

  // Persist the cart whenever it changes (keyed by restaurant + table)
  useEffect(() => {
    if (!restaurant) return;
    try {
      if (cart.length > 0) localStorage.setItem(cartKey, JSON.stringify(cart));
      else localStorage.removeItem(cartKey);
    } catch { /* storage errors ignored */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, restaurant]);

  // Clear the saved cart after a successful order
  useEffect(() => {
    if (placedOrder) {
      try { localStorage.removeItem(cartKey); } catch { /* storage errors ignored */ }
    }
  }, [placedOrder]);

  // Drop an applied coupon when the cart falls below its minimum amount
  useEffect(() => {
    if (!activeCoupon) return;
    const sub = cart.reduce((acc, curr) => acc + (Number(curr.price) * curr.quantity), 0);
    if (sub < (Number(activeCoupon.minOrderAmount) || 0)) {
      setActiveCoupon(null);
    }
  }, [cart, activeCoupon]);

  // Handle PayU redirect-back (?payu_return=1&txnid=...)
  useEffect(() => {
    if (searchParams.get('payu_return') !== '1') return;
    const txnid = searchParams.get('txnid');
    if (!txnid || !restId) return;

    (async () => {
      try {
        const order = await getOrder(restId, txnid);
        if (!order) return; // not our order / already handled

        // Already finalized (e.g. page refresh after success)
        if (order.paymentStatus === 'paid') {
          setPlacedOrder(order);
          setCart([]);
          setShowCart(false);
          return;
        }

        const payload = parsePayuReturn(searchParams);
        const { valid, reason } = await verifyPayuResponse(searchParams, (restPayu?.salt) || import.meta.env.VITE_PAYU_SALT || '');

        if (payload.status === 'success') {
          const updated = {
            ...order,
            status: 'accepted',
            paymentStatus: 'paid',
            paymentMethod: payload.paymentMethod,
            paymentId: payload.payuMoneyId || null,
            utr: payload.utr || null,
            hashVerified: valid ? true : false,
            updatedAt: new Date().toISOString(),
          };
          await updateOrderPayment(restId, txnid, updated);
          setPlacedOrder(updated);
          setCart([]);
          setShowCart(false);
          setPayuState(null);
        } else {
          await updateOrderPayment(restId, txnid, { paymentStatus: 'failed', updatedAt: new Date().toISOString() });
          setPayuState('failed');
          alert('Payment failed or cancelled. Please try again.');
        }
        if (!valid) {
          console.warn('[PayU] response hash not verified:', reason);
        }
      } catch (e) {
        console.error('[PayU] return handling error:', e);
      }
    })();
  }, [searchParams, restId]);

  // Inject YouPI universal script when configured
  useEffect(() => {
    if (!youpiEnabled) return;
    if (document.getElementById('youpi-pg-script')) return;
    const s = document.createElement('script');
    s.id = 'youpi-pg-script';
    s.src = youpiGatewayUrl.replace(/\/$/, '') + '/youpi.js';
    s.setAttribute('data-youpi-key', youpiPublicKey);
    s.setAttribute('data-currency', 'INR');
    s.async = true;
    document.head.appendChild(s);
  }, [youpiEnabled, youpiGatewayUrl, youpiPublicKey]);

  // Product Detail Modal State
  const [selectedProduct, setSelectedProduct] = useState(null);

  useEffect(() => {
    if (!restId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    async function loadRestaurantMenu() {
      const cacheKey = 'MenuMate_menuCache_' + restId;
      let cached;
      try {
        const entry = JSON.parse(sessionStorage.getItem(cacheKey));
        if (entry?.data?.restaurant?.id === restId && Date.now() - entry.ts < 120000) {
          cached = entry.data;
        }
      } catch { /* A blocked or full storage area should never prevent a scan. */ }

      try {
        const [r, cats, prods, cpns, table, cfg] = await loadMenu(restId, tableId, cached, payuEnabled);
        if (cancelled || !r) return;
        setRestaurant(r);
        setCategories(cats);
        setProducts(prods);
        setCoupons(cpns);
        setTableData(table);
        if (cfg?.merchantKey && cfg.salt) {
          setRestPayu({ key: cfg.merchantKey, salt: cfg.salt, env: cfg.env || 'test' });
        }

        if (!cached) {
          try {
            sessionStorage.setItem(cacheKey, JSON.stringify({
              ts: Date.now(),
              data: { restaurant: r, categories: cats, products: prods, coupons: cpns, tables: table ? [table] : [] }
            }));
          } catch { /* The menu still works without a cache. */ }
        }
      } catch (err) {
        console.error('Load menu failed:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadRestaurantMenu();
    return () => { cancelled = true; };
  }, [restId, tableId, payuEnabled]);

  // Fetch the live tracker in parallel with the user's cart review. Checkout
  // itself stays independent of this download on slow mobile networks.
  useEffect(() => {
    if (showCart) import('../lib/orderTracker.js').catch(() => {});
  }, [showCart]);

  // Cart operations
  const addToCart = (product) => {
    const existing = cart.find(item => item.id === product.id);
    if (existing) {
      setCart(cart.map(item => item.id === product.id ? { ...item, quantity: item.quantity + 1 } : item));
    } else {
      setCart([...cart, { ...product, quantity: 1 }]);
    }
  };

  const removeFromCart = (productId) => {
    const existing = cart.find(item => item.id === productId);
    if (existing && existing.quantity > 1) {
      setCart(cart.map(item => item.id === productId ? { ...item, quantity: item.quantity - 1 } : item));
    } else {
      setCart(cart.filter(item => item.id !== productId));
    }
  };

  const quantities = React.useMemo(() => new Map(cart.map(item => [item.id, item.quantity])), [cart]);
  const getProductQuantity = id => quantities.get(id) || 0;

  const handleApplyPromo = (e) => {
    e.preventDefault();
    setPromoError('');
    const code = promoCode.toUpperCase().trim();
    const coupon = coupons.find(c => c.code === code && c.isActive);
    
    if (!coupon) {
      setPromoError('Invalid or expired coupon code.');
      setActiveCoupon(null);
      return;
    }

    const sub = cart.reduce((acc, curr) => acc + (curr.price * curr.quantity), 0);
    if (sub < coupon.minOrderAmount) {
      setPromoError(`Minimum order of ₹${coupon.minOrderAmount} required.`);
      setActiveCoupon(null);
      return;
    }

    setActiveCoupon(coupon);
  };

  const handleCheckout = async () => {
    if (cart.length === 0 || !restaurant) return;

    const subtotal = cart.reduce((acc, curr) => acc + (curr.price * curr.quantity), 0);
    let discount = 0;
    if (activeCoupon) {
      if (activeCoupon.discountType === 'percent') {
        discount = subtotal * (activeCoupon.discountValue / 100);
      } else {
        discount = activeCoupon.discountValue;
      }
    }

    const currentTaxRate = restaurant.taxRate ?? 8;
    const discountedSubtotal = Math.max(0, subtotal - discount);
    const tax = discountedSubtotal * (currentTaxRate / 100);
    const total = discountedSubtotal + tax;

    const orderRecord = {
      id: `TT-${Date.now()}${Math.floor(1000 + Math.random() * 9000)}`,
      restaurantId: restaurant.id,
      tableId: tableId,
      tableName: tableData?.tableName || `Table ${tableId}`,
      items: cart.map(it => ({
        productId: it.id,
        name: it.name,
        price: it.price,
        quantity: it.quantity
      })),
      totalAmount: subtotal,
      discountAmount: discount,
      taxAmount: tax,
      taxRate: currentTaxRate,
      grandTotal: total,
      couponCode: activeCoupon ? activeCoupon.code : null,
      notes: specialInstructions,
      status: 'pending',
      createdAt: new Date().toISOString()
    };

    const orderId = orderRecord.id;

    // YouPI PG (self-hosted UPI gateway) checkout when configured
    if (youpiEnabled && typeof window !== 'undefined' && window.Youpi) {
      setLoading(true);
      window.Youpi.pay({
        order_id: orderId,
        amount: total,
        currency: 'INR',
        name: restaurant.name,
        description: `Order ${orderId}`,
        handler: async function (response) {
          try {
            const paidOrder = {
              ...orderRecord,
              status: 'accepted',
              paymentStatus: 'paid',
              utr: response && response.utr,
              paymentId: response && response.paymentId
            };
            await createOrder(restaurant.id, paidOrder);
            rememberOrder(paidOrder.id);
            setPlacedOrder(paidOrder);
            setCart([]);
            setShowCart(false);
          } catch (error) {
            console.error('Order save failed after payment:', error);
            alert('Payment received but order save failed. Please contact staff with UTR: ' + (response && response.utr));
          } finally {
            setLoading(false);
          }
        },
        onClose: function () {
          setLoading(false);
        }
      });
      return;
    }

    // PayU UPI gateway checkout
    if (payuConfigured) {
      setLoading(true);
      setPayuState('processing');
      try {
        // 1. Create order as pending first (txnid = order id)
        await createOrder(restaurant.id, {
          ...orderRecord,
          paymentStatus: 'pending',
          paymentMethod: 'UPI (PayU)'
        });
        rememberOrder(orderId);

        // 2. Redirect to PayU checkout
        const returnUrl = `${window.location.origin}/customer?r=${restaurant.id}&t=${tableId}&payu_return=1`;
        const payuAmount = Math.round(total * 100) / 100;
        await startPayuRedirect({
          orderId,
          amount: payuAmount,
          productinfo: `Order ${orderId}`,
          firstName: 'Guest',
          email: 'guest@menumate.app',
          restaurantId: restaurant.id,
          returnUrl,
          credentials: restPayu || {},
        });
        // Page navigates away to PayU — keep UI state until return
      } catch (error) {
        console.error('PayU checkout failed:', error);
        setPayuState('failed');
        alert('Failed to start payment. Please try again.');
        setLoading(false);
      }
      return;
    }

    // UPI selected but no PayU configured → show manual UPI deep-link flow
    if (paymentMethod === 'upi') {
      setPendingUpiOrder({ ...orderRecord, paymentStatus: 'pending', paymentMethod: 'UPI (Manual)' });
      setShowUpiModal(true);
      return;
    }

    // Fallback: direct order (cash at counter / no gateway configured)
    setLoading(true);
    try {
      const cashOrder = { ...orderRecord, paymentStatus: 'pending', paymentMethod: 'Cash' };
      await createOrder(restaurant.id, cashOrder);
      rememberOrder(cashOrder.id);
      setPlacedOrder(cashOrder);
      setCart([]);
      setShowCart(false);
    } catch (error) {
      console.error("Checkout failed:", error);
      alert("Failed to place order. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  // DEV ONLY: simulate a successful PayU UPI return (used when no credentials configured)
  const simulatePayuSuccess = async () => {
    if (cart.length === 0 || !restaurant) return;
    setLoading(true);
    try {
      const subtotal = cart.reduce((acc, curr) => acc + (curr.price * curr.quantity), 0);
      let discount = 0;
      if (activeCoupon) {
        discount = activeCoupon.discountType === 'percent'
          ? subtotal * (activeCoupon.discountValue / 100)
          : activeCoupon.discountValue;
      }
      const currentTaxRate = restaurant.taxRate ?? 8;
      const discountedSubtotal = Math.max(0, subtotal - discount);
      const tax = discountedSubtotal * (currentTaxRate / 100);
      const total = Math.round((discountedSubtotal + tax) * 100) / 100;

      const orderId = `TT-${Math.floor(1000 + Math.random() * 9000)}`;
      const orderRecord = {
        id: orderId,
        restaurantId: restaurant.id,
        tableId,
        tableName: tableData?.tableName || `Table ${tableId}`,
        items: cart.map(it => ({ productId: it.id, name: it.name, price: it.price, quantity: it.quantity })),
        totalAmount: subtotal,
        discountAmount: discount,
        taxAmount: tax,
        taxRate: currentTaxRate,
        grandTotal: total,
        couponCode: activeCoupon ? activeCoupon.code : null,
        notes: specialInstructions,
        status: 'pending',
        paymentStatus: 'pending',
        paymentMethod: 'UPI (PayU)',
        createdAt: new Date().toISOString(),
      };

      await createOrder(restaurant.id, orderRecord);

      const paidOrder = {
        ...orderRecord,
        status: 'accepted',
        paymentStatus: 'paid',
        paymentMethod: 'UPI (PayU)',
        paymentId: `test_${Date.now()}`,
        utr: `SIM${Date.now().toString().slice(-8)}`,
        hashVerified: true,
        updatedAt: new Date().toISOString(),
      };
      await updateOrderPayment(restaurant.id, orderId, paidOrder);
      rememberOrder(orderId);
      setPlacedOrder(paidOrder);
      setCart([]);
      setShowCart(false);
    } catch (error) {
      console.error('Simulation failed:', error);
      alert('Simulation failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Confirm manual UPI payment (deep-link flow, no PG) — creates the order
  const confirmUpiPayment = async () => {
    if (!pendingUpiOrder) return;
    setLoading(true);
    try {
      const finalOrder = {
        ...pendingUpiOrder,
        utr: upiTrx.utr.trim() || null,
        needsStaffConfirmation: true,
        updatedAt: new Date().toISOString(),
      };
      await createOrder(restaurant.id, finalOrder);
      rememberOrder(finalOrder.id);
      setPlacedOrder(finalOrder);
      setCart([]);
      setShowCart(false);
      setShowUpiModal(false);
      setPendingUpiOrder(null);
      setUpiTrx({ utr: '' });
    } catch (error) {
      console.error('UPI order failed:', error);
      alert('Failed to place order. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Build UPI deep-link for a pending order (works without any PG)
  // Reuse one transaction URL for both the QR and the app button. Typing
  // a UTR must not regenerate the QR code or change the transaction reference.
  const upiLink = React.useMemo(() => {
    const order = pendingUpiOrder;
    if (!order || !restaurant?.upiId) return '';
    const amount = Number(order.grandTotal).toFixed(2);
    const txnRef = `MN${Date.now()}${Math.floor(1000 + Math.random() * 9000)}`;
    const note = `Order ${order.id}`;
    return [
      'upi://pay?',
      `pa=${encodeURIComponent(restaurant.upiId)}`,
      `&pn=${encodeURIComponent(restaurant.name)}`,
      `&am=${amount}`,
      '&cu=INR',
      `&tn=${encodeURIComponent(note)}`,
      `&tr=${txnRef}`,
    ].join('');
  }, [pendingUpiOrder, restaurant]);

  // Filter products by category and query search
  const filteredProducts = React.useMemo(() => products.filter(prod => {
    if (!prod.isAvailable) return false;
    const matchesCategory = activeCategory === 'all' || prod.categoryId === activeCategory;
    const matchesSearch = prod.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
                          (prod.description || '').toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesSearch;
  }), [products, activeCategory, searchQuery]);

  const popularProducts = React.useMemo(() => products.filter(p => p.isPopular && p.isAvailable), [products]);

  // Pricing calculations
  const cartSubtotal = cart.reduce((acc, curr) => acc + (curr.price * curr.quantity), 0);
  let cartDiscount = 0;
  if (activeCoupon) {
    if (activeCoupon.discountType === 'percent') {
      cartDiscount = cartSubtotal * (activeCoupon.discountValue / 100);
    } else {
      cartDiscount = activeCoupon.discountValue;
    }
  }
  const cartTax = (cartSubtotal - cartDiscount) * ((restaurant?.taxRate ?? 8) / 100);
  const cartGrandTotal = Math.max(0, cartSubtotal - cartDiscount + cartTax);

  if ((loading && !restaurant) || (restoring && !placedOrder && restId)) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-4">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-semibold text-slate-500">Detecting Restaurant and Table...</p>
        </div>
      </div>
    );
  }

  if (!restaurant) {
    return (
      <div className="min-h-screen bg-slate-50 p-6 flex flex-col items-center justify-center text-center">
        <div className="p-4 bg-red-50 rounded-full text-red-500 text-3xl mb-4"><FiX /></div>
        <h3 className="text-xl font-bold font-display text-slate-900 mb-2">Invalid MenuMate Scan</h3>
        <p className="text-slate-500 text-sm max-w-sm font-light mb-6">
          This QR code has expired or is not configured inside the MenuMate subscriber database. Please re-scan table code.
        </p>
        <button onClick={() => window.location.href = '/'} className="px-5 py-2.5 bg-slate-900 text-white rounded-xl text-xs font-semibold shadow hover:bg-slate-800">
          Return to Launchpad
        </button>
      </div>
    );
  }

  if (restaurant.status === 'suspended') {
    return (
      <div className="min-h-screen bg-slate-50 p-6 flex flex-col items-center justify-center text-center">
        <div className="p-4 bg-red-50 rounded-full text-red-500 text-3xl mb-4"><FiX /></div>
        <h3 className="text-xl font-bold font-display text-slate-900 mb-2">Service Temporarily Offline</h3>
        <p className="text-slate-500 text-sm max-w-sm font-light mb-6">
          This restaurant is temporarily offline. Please contact the staff or administrator for assistance.
        </p>
      </div>
    );
  }

  // RENDER TRACKER STATE
  if (placedOrder) {
    const steps = ['pending', 'accepted', 'preparing', 'ready', 'served', 'completed'];
    const currentStepIndex = steps.indexOf(placedOrder.status);

    const getStepStatusClass = (stepName) => {
      const idx = steps.indexOf(stepName);
      if (idx < currentStepIndex) return 'bg-teal-600 text-white border-teal-500';
      if (idx === currentStepIndex) return 'bg-blue-600 text-white border-blue-500 font-bold scale-110';
      return 'bg-slate-100 text-slate-400 border-slate-200';
    };

    const subtotalVal = placedOrder.totalAmount ?? placedOrder.subtotal ?? (placedOrder.items?.reduce((acc, curr) => acc + (curr.price * curr.quantity), 0) || 0);
    const discountVal = placedOrder.discountAmount ?? placedOrder.discount ?? 0;
    const taxVal = placedOrder.taxAmount ?? placedOrder.gstAmount ?? 0;
    const serviceChargeVal = placedOrder.serviceChargeAmount ?? 0;
    const grandTotalVal = placedOrder.grandTotal ?? 0;
    const couponCodeVal = placedOrder.couponCode;
    const taxRateVal = placedOrder.taxRate ?? restaurant?.taxRate;

    return (
      <div className="customer-view min-h-screen bg-slate-50 flex flex-col max-w-md mx-auto relative shadow-2xl overflow-hidden border-x">
        {/* Tracker Header */}
        <div className="bg-slate-900 text-white p-6 space-y-3 relative shrink-0">
          <div className="flex justify-between items-center">
            <h2 className="text-xl font-extrabold font-display">Live Order Tracker</h2>
            <span className="text-[10px] bg-blue-500/10 text-blue-400 font-mono font-bold px-2.5 py-0.5 rounded-full border border-blue-500/20 uppercase">
              Table ID: {placedOrder.tableName || 'Seated Table'}
            </span>
          </div>
          {trackingError && <p role="alert" className="text-xs text-amber-300">Live updates unavailable. Refresh to reconnect.</p>}
          <p className="text-slate-400 text-xs font-light leading-relaxed">
            Your culinary selection has been dispatched directly to the chef's counter! Watch the progress of your cooking live.
          </p>
        </div>

        {/* Tracker Progress bar column */}
        <div className="flex-1 p-6 space-y-8 overflow-y-auto">
          
          <div className="flex flex-col relative space-y-8 pl-10 border-l border-slate-200 ml-4 py-2">
            {[
              { id: 'pending', title: 'Order Submitted', desc: 'Awaiting restaurant host verification.' },
              { id: 'accepted', title: 'Order Confirmed', desc: 'Host approved. Forwarding to kitchen display.' },
              { id: 'preparing', title: 'Preparing Food', desc: 'Chefs are currently baking and frying your selections.' },
              { id: 'ready', title: 'Ready to Dispatch', desc: 'Food is cooked and plated! Server is picking it up.' },
              { id: 'served', title: 'Served', desc: 'Placed at your table. Enjoy your premium meal!' },
              { id: 'completed', title: 'Ticket Completed', desc: 'Payment settled. Thank you for using MenuMate!' }
            ].map(step => {
              const active = placedOrder.status === step.id;
              return (
                <div key={step.id} className="relative group">
                  
                  {/* Step bubble overlay */}
                  <span className={`absolute left-[-50px] top-0 w-8 h-8 rounded-full border-2 flex items-center justify-center text-xs transition-all duration-300 ${getStepStatusClass(step.id)}`}>
                    {steps.indexOf(step.id) < currentStepIndex ? <FiCheck /> : (steps.indexOf(step.id) + 1)}
                  </span>

                  <div>
                    <h4 className={`text-sm font-bold ${active ? 'text-slate-900 text-base font-extrabold' : 'text-slate-500'}`}>{step.title}</h4>
                    <p className="text-xs text-slate-400 mt-1 font-light leading-normal">{step.desc}</p>
                  </div>

                </div>
              );
            })}
          </div>

          {/* Placed Order details receipt */}
          <div className="bg-white border p-5 rounded-2xl space-y-4 shadow-sm">
            <h4 className="font-bold text-slate-800 text-sm">Selection Receipts (Order #{placedOrder.id})</h4>
            <div className="space-y-2 text-xs divide-y divide-slate-50">
              {placedOrder.items.map((it, idx) => (
                <div key={idx} className="flex justify-between items-center py-2">
                  <span className="font-semibold text-slate-700">{it.name} <span className="text-slate-400 font-normal">x{it.quantity}</span></span>
                  <span className="font-mono font-bold text-slate-800">₹{(it.price * it.quantity).toFixed(2)}</span>
                </div>
              ))}
            </div>

            <div className="border-t pt-3 space-y-2 text-xs text-slate-500 font-medium font-display">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-mono text-slate-700 font-bold">₹{subtotalVal.toFixed(2)}</span>
              </div>

              {discountVal > 0 && (
                <div className="flex justify-between text-teal-600 font-semibold">
                  <span>Coupon {couponCodeVal ? `(${couponCodeVal})` : ''}</span>
                  <span className="font-mono font-bold">-₹{discountVal.toFixed(2)}</span>
                </div>
              )}

              {taxVal > 0 && (
                <div className="flex justify-between">
                  <span>GST {taxRateVal ? `(${taxRateVal}%)` : ''}</span>
                  <span className="font-mono text-slate-700 font-bold">₹{taxVal.toFixed(2)}</span>
                </div>
              )}

              {serviceChargeVal > 0 && (
                <div className="flex justify-between">
                  <span>Service Charge {placedOrder.serviceChargeRate ? `(${placedOrder.serviceChargeRate}%)` : ''}</span>
                  <span className="font-mono text-slate-700 font-bold">₹{serviceChargeVal.toFixed(2)}</span>
                </div>
              )}

              <div className="border-t border-dashed pt-2 flex justify-between text-sm font-bold text-slate-900">
                <span>Grand Total Paid</span>
                <span className="font-mono font-extrabold text-blue-600">₹{grandTotalVal.toFixed(2)}</span>
              </div>
            </div>
          </div>

        </div>

        {/* Order again footer */}
        <div className="p-4 bg-white border-t shrink-0 text-center">
          <button 
            onClick={() => {
              setSavedId(null);
              try { localStorage.removeItem(lastOrderKey); } catch { /* optional storage */ }
              setPlacedOrder(null);
              setCart([]);
            }} 
            className="w-full py-3 bg-slate-900 hover:bg-slate-800 text-white font-bold text-sm rounded-xl shadow transition-colors cursor-pointer"
          >
            Order Something Else
          </button>
        </div>
      </div>
    );
  }

  // CUSTOMER MENU SCREEN
  return (
    <div className="customer-view min-h-screen bg-slate-50 flex flex-col max-w-md mx-auto relative shadow-2xl overflow-hidden border-x pb-20">
      
      {/* Dynamic Colored header background based on theme */}
      <header 
        style={{ backgroundColor: menuHeaderColor(restaurant.themeColor) }}
        className="text-white p-6 relative shrink-0"
      >
        <div className="flex gap-4 items-center">
          <img 
            fetchPriority="high" decoding="async" src={restaurant.logoUrl || undefined}
            alt={restaurant.name} 
            className="w-16 h-16 rounded-2xl object-cover border border-white/20 shadow-lg bg-slate-950"
            onError={imageFallback("https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&q=80&w=400")}
          />
          <div className="flex-1 min-w-0">
            <h1 className="text-2xl font-extrabold font-display leading-tight tracking-tight truncate">{restaurant.name}</h1>
            <p className="text-xs text-white/80 font-light mt-1 line-clamp-2 leading-relaxed">{restaurant.description}</p>
            <div className="flex items-center gap-1 text-[10px] text-white/90 bg-black/20 px-2 py-0.5 rounded-full mt-2 w-max border border-white/10 font-bold uppercase tracking-wider">
              <FiMapPin /> {tableData?.tableName || `Table ${tableId}`}
            </div>
          </div>
        </div>
      </header>

      {/* Floating Cart Button */}
      {cart.length > 0 && (
        <button 
          onClick={() => setShowCart(true)}
          className="fixed bottom-6 left-1/2 -translate-x-1/2 w-[90%] max-w-[360px] btn-primary py-3 px-5 rounded-2xl shadow-2xl flex justify-between items-center z-40 transition-all scale-105 backdrop-blur"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-6 h-6 rounded-lg bg-white text-blue-800 font-bold text-xs flex items-center justify-center font-mono">
              {cart.reduce((acc, curr) => acc + curr.quantity, 0)}
            </div>
            <span className="text-sm uppercase tracking-wider">View Selection Cart</span>
          </div>
          <span className="font-mono text-base font-extrabold text-white">₹{cartSubtotal.toFixed(2)}</span>
        </button>
      )}

      {/* Main categories + listings */}
      <div className="flex-1 overflow-y-auto p-4 space-y-6">
        
        {/* Search bar */}
        <div className="relative">
          <FiSearch className="absolute left-4 top-3.5 text-slate-400" />
          <input 
            type="text"
            placeholder="Search delicious culinary specialties..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-white border border-slate-200 rounded-2xl py-2.5 pl-11 pr-4 text-sm text-slate-800 focus:outline-none focus:border-blue-500 shadow-sm"
          />
        </div>

        {/* Scrolling categories selector */}
        <div className="flex gap-2 overflow-x-auto no-scrollbar py-1">
          <button 
            onClick={() => setActiveCategory('all')}
            className={`px-4 py-2 rounded-xl text-xs font-bold shrink-0 transition-colors cursor-pointer ${
              activeCategory === 'all' 
                ? 'bg-slate-900 text-white shadow-sm' 
                : 'bg-white text-slate-500 border border-slate-200'
            }`}
          >
            All Specialties
          </button>
          {categories.map(cat => (
            <button 
              key={cat.id}
              onClick={() => setActiveCategory(cat.id)}
              className={`px-4 py-2 rounded-xl text-xs font-bold shrink-0 transition-colors cursor-pointer ${
                activeCategory === cat.id 
                  ? 'bg-slate-900 text-white shadow-sm' 
                  : 'bg-white text-slate-500 border border-slate-200'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>

        {/* CHEF'S POPULAR ACCENTS SLIDER */}
        {activeCategory === 'all' && searchQuery === '' && popularProducts.length > 0 && (
          <div className="space-y-3">
            <h3 className="font-bold font-display text-slate-900 text-sm tracking-tight flex items-center gap-1.5">
              ⭐ Today's Popular Selections
            </h3>
            <div className="flex gap-4 overflow-x-auto no-scrollbar py-1">
              {popularProducts.map(prod => (
                <div 
                  key={prod.id} 
                  onClick={() => setSelectedProduct(prod)}
                  className="premium-card p-3 flex flex-col justify-between shrink-0 w-44 cursor-pointer"
                >
                  <img 
                    loading="lazy" decoding="async" src={prod.imageUrl || undefined}
                    alt={prod.name} 
                    className="w-full h-24 object-cover rounded-xl bg-slate-100" 
                    onError={imageFallback("https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&q=80&w=400")}
                  />
                  <div className="space-y-1.5 pt-2 flex-1 flex flex-col justify-between">
                    <div>
                      <h4 className="font-bold text-slate-900 text-xs truncate">{prod.name}</h4>
                      <p className="text-[10px] text-slate-600 font-mono font-bold">₹{Number(prod.price).toFixed(2)}</p>
                    </div>

                    <div className="pt-2 flex justify-between items-center">
                      <span className="text-[9px] text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded-full font-bold">Popular</span>
                      <button 
                        onClick={(e) => {
                          e.stopPropagation();
                          addToCart(prod);
                        }}
                        className="p-1 rounded-full bg-slate-900 hover:bg-slate-800 text-white transition-all cursor-pointer"
                      >
                        <FiPlus className="text-xs" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* MASTER PRODUCTS LIST */}
        <div className="space-y-4">
          <h3 className="font-bold font-display text-slate-900 text-sm tracking-tight">
            {activeCategory === 'all' ? 'All Menu Specialties' : categories.find(c => c.id === activeCategory)?.name}
          </h3>

          <div className="space-y-3.5">
            {filteredProducts.map(prod => {
              const qty = getProductQuantity(prod.id);
              return (
                <div 
                  key={prod.id}
                  onClick={() => setSelectedProduct(prod)}
                  className="menu-product premium-card p-3 flex gap-4 items-center justify-between cursor-pointer relative"
                >
                  <img 
                    loading="lazy" decoding="async" src={prod.imageUrl || undefined}
                    alt={prod.name} 
                    className="w-16 h-16 rounded-xl object-cover bg-slate-50 shrink-0 border"
                    onError={imageFallback("https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&q=80&w=400")}
                  />

                  <div className="flex-1 min-w-0 pr-1 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <h4 className="font-bold text-slate-900 text-sm truncate leading-tight">{prod.name}</h4>
                      {prod.isSpecial && <span className="bg-teal-600 text-white font-extrabold text-[8px] uppercase px-1 rounded">Chef</span>}
                    </div>
                    <p className="text-xs text-slate-500 line-clamp-1 leading-normal font-light">{prod.description}</p>
                    <p className="font-mono text-xs font-bold text-slate-800">₹{Number(prod.price).toFixed(2)}</p>
                  </div>

                  {/* Quantity selector overlay */}
                  <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                    {qty > 0 ? (
                      <div className="flex items-center gap-2 bg-slate-100 border p-1 rounded-xl">
                        <button onClick={() => removeFromCart(prod.id)} className="w-6 h-6 rounded-lg bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center cursor-pointer shadow-sm"><FiMinus className="text-xs" /></button>
                        <span className="font-mono text-xs font-bold text-slate-800 px-1">{qty}</span>
                        <button onClick={() => addToCart(prod)} className="w-6 h-6 rounded-lg bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center cursor-pointer shadow-sm"><FiPlus className="text-xs" /></button>
                      </div>
                    ) : (
                      <button 
                        onClick={() => addToCart(prod)}
                        className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 active:bg-black text-white font-bold text-xs shadow-sm cursor-pointer"
                      >
                        Add
                      </button>
                    )}
                  </div>

                </div>
              );
            })}
            {filteredProducts.length === 0 && (
              <div className="text-center py-10 text-slate-400 text-xs">No culinary specialties match your filters.</div>
            )}
          </div>
        </div>

      </div>

      {/* DETAILED DIALOG MODAL */}
      {selectedProduct && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl animate-fade-in text-slate-800">
            <div className="relative h-56 bg-slate-100">
              <img 
                src={selectedProduct.imageUrl} 
                alt={selectedProduct.name} 
                className="w-full h-full object-cover" 
                onError={imageFallback("https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&q=80&w=400")}
              />
              <button 
                onClick={() => setSelectedProduct(null)} 
                className="absolute top-4 right-4 w-8 h-8 rounded-full bg-black/40 hover:bg-black/60 text-white flex items-center justify-center backdrop-blur shadow"
              >
                <FiX />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="space-y-1">
                <div className="flex justify-between items-start">
                  <h3 className="text-lg font-bold font-display text-slate-900">{selectedProduct.name}</h3>
                  <span className="font-mono text-base font-extrabold text-slate-900">₹{Number(selectedProduct.price).toFixed(2)}</span>
                </div>
                <div className="flex gap-2">
                  {selectedProduct.isPopular && <span className="bg-blue-100 text-blue-800 font-bold uppercase text-[9px] px-2 py-0.5 rounded">Popular selection</span>}
                  {selectedProduct.isSpecial && <span className="bg-teal-600 text-white font-bold uppercase text-[9px] px-2 py-0.5 rounded">Chef's pick</span>}
                </div>
              </div>

              <p className="text-xs text-slate-500 leading-relaxed font-light">{selectedProduct.description || 'Artisanal culinary preparation made by master chefs in the house.'}</p>
              
              <div className="pt-3 border-t flex justify-between items-center">
                <span className="text-xs text-slate-400 font-medium">Configure to Cart</span>
                <div className="flex items-center gap-2 bg-slate-100 border p-1 rounded-xl">
                  <button onClick={() => removeFromCart(selectedProduct.id)} className="w-7 h-7 rounded-lg bg-white text-slate-700 flex items-center justify-center cursor-pointer shadow-sm"><FiMinus /></button>
                  <span className="font-mono text-xs font-bold text-slate-800 px-2">{getProductQuantity(selectedProduct.id)}</span>
                  <button onClick={() => addToCart(selectedProduct)} className="w-7 h-7 rounded-lg bg-white text-slate-700 flex items-center justify-center cursor-pointer shadow-sm"><FiPlus /></button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SLIDING VIEW CART MODAL PANEL */}
      {showCart && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-end justify-center">
          <div className="w-full max-w-md bg-white rounded-t-3xl overflow-hidden shadow-2xl animate-fade-in flex flex-col max-h-[85vh]">
            
            {/* Header */}
            <div className="px-5 py-4 border-b flex justify-between items-center bg-slate-900 text-white shrink-0">
              <div className="flex items-center gap-2">
                <FiShoppingBag className="text-blue-400" />
                <h3 className="font-bold text-sm tracking-tight uppercase">Culinary Selection Cart</h3>
              </div>
              <button onClick={() => setShowCart(false)} className="text-slate-400 hover:text-white"><FiX className="text-xl" /></button>
            </div>

            {/* Cart content scrollable */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              
              <div className="space-y-3.5 divide-y divide-slate-100">
                {cart.map(item => (
                  <div key={item.id} className="flex justify-between items-center py-2 text-xs">
                    <div>
                      <h4 className="font-bold text-slate-900">{item.name}</h4>
                      <p className="text-slate-400 font-mono mt-0.5">₹{item.price.toFixed(2)} x {item.quantity}</p>
                    </div>
                    <div className="flex items-center gap-2 bg-slate-100 border p-1 rounded-lg shrink-0">
                      <button onClick={() => removeFromCart(item.id)} className="w-5 h-5 rounded-md bg-white text-slate-700 flex items-center justify-center cursor-pointer shadow-xs"><FiMinus className="text-[10px]" /></button>
                      <span className="font-mono font-bold text-slate-800 text-[11px] px-1">{item.quantity}</span>
                      <button onClick={() => addToCart(item)} className="w-5 h-5 rounded-md bg-white text-slate-700 flex items-center justify-center cursor-pointer shadow-xs"><FiPlus className="text-[10px]" /></button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Special Instructions text */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                  <FiMessageSquare /> Special cooking instructions
                </label>
                <textarea 
                  rows="2"
                  placeholder="e.g. No sesame oil, well done burger, extra napkins..."
                  value={specialInstructions}
                  onChange={(e) => setSpecialInstructions(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs focus:outline-none focus:border-blue-500 text-slate-700"
                />
              </div>

              {/* Coupons form input */}
              <form onSubmit={handleApplyPromo} className="space-y-2">
                <label className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Apply Store Coupon</label>
                <div className="flex gap-2">
                  <input 
                    type="text"
                    placeholder="Enter code e.g. WELCOME10"
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value)}
                    className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs text-slate-800 focus:outline-none uppercase"
                  />
                  <button type="submit" className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 rounded-xl text-xs font-bold text-white cursor-pointer">
                    Apply
                  </button>
                </div>
                {promoError && <p className="text-[10px] text-red-500 font-semibold">{promoError}</p>}
                {activeCoupon && (
                  <p className="text-[10px] text-teal-600 font-semibold flex items-center gap-1 animate-pulse">
                    <FiCheck /> Promo code applied: {activeCoupon.discountType === 'percent' ? `${activeCoupon.discountValue}% off` : `₹${activeCoupon.discountValue} off`}!
                  </p>
                )}
              </form>

              {/* Pricing overview breakdown */}
              <div className="border-t pt-4 space-y-2 text-xs text-slate-500 font-medium font-display">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="font-mono text-slate-700 font-bold">₹{cartSubtotal.toFixed(2)}</span>
                </div>
                {cartDiscount > 0 && (
                  <div className="flex justify-between text-teal-600">
                    <span>Discount applied</span>
                    <span className="font-mono font-bold">-₹{cartDiscount.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Taxes & Service ({restaurant.taxRate ?? 8}%)</span>
                  <span className="font-mono text-slate-700 font-bold">₹{cartTax.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-sm font-bold text-slate-900 pt-1.5 border-t border-dashed">
                  <span>Grand Total</span>
                  <span className="font-mono text-blue-600 text-base font-extrabold">₹{cartGrandTotal.toFixed(2)}</span>
                </div>
              </div>

            </div>

            {/* Place checkout */}
            <div className="p-4 bg-slate-50 border-t shrink-0">
              {/* Payment method selector */}
              <div className="mb-3 space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-600">Payment Method</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('cash')}
                    className={`py-2.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                      paymentMethod === 'cash'
                        ? 'border-blue-500 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    💵 Cash at Counter
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('upi')}
                    disabled={!restaurant.upiId && !payuConfigured}
                    className={`py-2.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      paymentMethod === 'upi'
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    📱 UPI / Online
                  </button>
                </div>
                {paymentMethod === 'upi' && !restaurant.upiId && !payuConfigured && (
                  <p className="text-[10px] text-amber-600">Restaurant ne abhi UPI ID set nahi kiya — Cash select karo.</p>
                )}
                {paymentMethod === 'upi' && restaurant.upiId && !payuConfigured && (
                  <p className="text-[10px] text-slate-400">UPI payment link next screen pe dikhega (0% fee).</p>
                )}
              </div>

              <button 
                onClick={handleCheckout}
                disabled={loading}
                className="w-full py-3 btn-primary disabled:opacity-50 text-white font-bold text-sm rounded-xl shadow-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {loading ? (
                  <span>Processing Checkout...</span>
                ) : (
                  <>
                    <span>{paymentMethod === 'upi' && !payuConfigured ? 'Proceed to UPI Payment' : 'Confirm Order Checkout'}</span>
                    <FiArrowRight />
                  </>
                )}
              </button>
              {import.meta.env.DEV && !payuConfigured && (
                <button
                  onClick={simulatePayuSuccess}
                  disabled={loading || cart.length === 0}
                  className="mt-2 w-full py-2 text-xs font-semibold rounded-xl border border-dashed border-emerald-400 text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer"
                >
                  🧪 Simulate PayU UPI Success (dev)
                </button>
              )}
            </div>

          </div>
        </div>
      )}

      {/* Manual UPI payment modal (deep-link; no PG fee) */}
      {showUpiModal && pendingUpiOrder && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-end justify-center">
          <div className="bg-white w-full max-w-md rounded-t-3xl p-5 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-extrabold text-slate-900">UPI Payment</h3>
              <button onClick={() => setShowUpiModal(false)} className="p-1.5 rounded-full hover:bg-slate-100 text-slate-500 cursor-pointer">
                <FiX />
              </button>
            </div>

            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 mb-4 text-center">
              <p className="text-[11px] uppercase tracking-wide text-emerald-600 font-bold mb-1">Amount to pay</p>
              <p className="text-2xl font-extrabold text-slate-900">₹{Number(pendingUpiOrder.grandTotal).toFixed(2)}</p>
              <p className="text-[11px] text-slate-500 mt-1">Order #{pendingUpiOrder.id}</p>
            </div>

            {restaurant.upiId ? (
              <>
                <div className="flex flex-col items-center gap-3 mb-4">
                  <QrImage value={upiLink}
                    alt="UPI QR"
                    className="w-48 h-48 rounded-2xl border border-slate-200 bg-white p-2"
                  />
                  <a
                    href={upiLink}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 px-4 py-2.5 rounded-xl transition-colors"
                  >
                    Open UPI App <FiArrowRight />
                  </a>
                </div>

                <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-600 mb-1">UPI Transaction ID / UTR (optional)</label>
                <input
                  value={upiTrx.utr}
                  onChange={(e) => setUpiTrx({ utr: e.target.value })}
                  placeholder="e.g. 414123456789"
                  className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-emerald-500 mb-3"
                />

                <button
                  onClick={confirmUpiPayment}
                  disabled={loading}
                  className="w-full py-3 bg-slate-900 hover:bg-slate-800 text-white font-bold text-sm rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {loading ? 'Placing Order...' : '✅ I have paid — Place Order'}
                </button>
                <p className="text-[10px] text-slate-400 text-center mt-2">Staff will confirm your payment on the counter.</p>
              </>
            ) : (
              <p className="text-center text-sm text-slate-500">Restaurant ne UPI ID configure nahi kiya. Apna payment method Cash select karo.</p>
            )}
          </div>
        </div>
      )}

    </div>
  );
}
