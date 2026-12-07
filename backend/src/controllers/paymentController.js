import Razorpay from 'razorpay';
import crypto from 'crypto';
import Order from '../models/Order.js';
import Product from '../models/Product.js';
import Settings from '../models/Settings.js';
import WaitingCheckout from '../models/WaitingCheckout.js';
import AbandonedCart from '../models/AbandonedCart.js';
import { sendCapi } from '../services/metaCapi.js';

const validateRazorpayConfig = () => {
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_SECRET_KEY) {
    console.error('❌ Razorpay configuration missing:');
    console.error('   RAZORPAY_KEY_ID:', process.env.RAZORPAY_KEY_ID ? '✓' : '✗ MISSING');
    console.error('   RAZORPAY_SECRET_KEY:', process.env.RAZORPAY_SECRET_KEY ? '✓' : '✗ MISSING');
    return false;
  }
  return true;
};

const getRazorpayInstance = () => {
  if (!validateRazorpayConfig()) {
    throw new Error('Razorpay is not configured. Please set RAZORPAY_KEY_ID and RAZORPAY_SECRET_KEY environment variables.');
  }

  return new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_SECRET_KEY
  });
};

/**
 * Validate cart items against DB products and compute authoritative totals
 * WITHOUT decrementing product stock.
 */
const validateAndPriceCheckoutItems = async (items, { strictStockCheck = true } = {}) => {
  let settings = await Settings.findOne().sort({ updatedAt: -1 });
  if (!settings) {
    settings = await Settings.create({});
  }

  const gstEnabled = settings.gstEnabled !== undefined ? settings.gstEnabled : true;
  const gstPercentage = settings.gstPercentage !== undefined ? settings.gstPercentage : 18;
  const shippingFee = settings.shippingFee !== undefined ? settings.shippingFee : 0;
  const freeShippingAbove = settings.freeShippingAbove !== undefined ? settings.freeShippingAbove : 999;
  const shippingEnabled = settings.shippingEnabled !== undefined ? settings.shippingEnabled : true;

  let subtotal = 0;
  let tax = 0;
  const validatedItems = [];

  for (const item of items) {
    if (!item.productId || !item.quantity || !item.size) {
      throw new Error('Each item must have productId, quantity, and size');
    }

    const product = await Product.findById(item.productId);
    if (!product || !product.isActive) {
      throw new Error(`Product not found or inactive: ${item.name || item.productId}`);
    }

    const sizeIndex = product.sizes.findIndex(s => s.size === item.size);
    if (sizeIndex === -1) {
      throw new Error(`Size ${item.size} not available for ${product.name}`);
    }

    if (strictStockCheck && product.sizes[sizeIndex].stock < item.quantity) {
      throw new Error(`Insufficient stock for ${product.name} (size: ${item.size})`);
    }

    const verifiedUnitPrice = (product.discountPrice && product.discountPrice > 0 && product.discountPrice < product.price)
      ? product.discountPrice
      : product.price;

    const itemSubtotal = verifiedUnitPrice * item.quantity;
    subtotal += itemSubtotal;

    if (gstEnabled && product.gstApplicable !== false) {
      const pct = product.gstPercentage !== undefined ? product.gstPercentage : gstPercentage;
      tax += Math.round(itemSubtotal * (pct / 100));
    }

    validatedItems.push({
      productId: product._id,
      name: product.name,
      price: verifiedUnitPrice,
      quantity: item.quantity,
      size: item.size,
      color: item.color || '',
      image: item.image || product.images?.[0]?.url || ''
    });
  }

  let shipping = 0;
  if (shippingEnabled && subtotal < freeShippingAbove) {
    shipping = shippingFee;
  }

  const total = subtotal + tax + shipping;

  return { validatedItems, subtotal, tax, shipping, total };
};

/**
 * Convert a verified paid WaitingCheckout record into an actual placed Order,
 * decrement product stock, trigger analytics/CAPI, and mark WaitingCheckout converted.
 */
const convertWaitingCheckoutToOrder = async (waitingCheckout, razorpayPaymentId, razorpayOrderId, req = null) => {
  // Check idempotency: if already converted to an order, return it
  if (waitingCheckout.status === 'converted' && waitingCheckout.convertedOrderId) {
    const existing = await Order.findById(waitingCheckout.convertedOrderId)
      .populate('userId', 'email fullName phone')
      .populate('items.productId', 'name images');
    if (existing) return existing;
  }

  // Also check if another concurrent request (verify vs webhook) already created this order
  const effectiveRzpOrderId = razorpayOrderId || waitingCheckout.razorpayOrderId;
  if (effectiveRzpOrderId) {
    const existingByRzp = await Order.findOne({ razorpayOrderId: effectiveRzpOrderId })
      .populate('userId', 'email fullName phone')
      .populate('items.productId', 'name images');
    if (existingByRzp) {
      await WaitingCheckout.findByIdAndUpdate(waitingCheckout._id, {
        status: 'converted',
        convertedOrderId: existingByRzp._id,
        razorpayPaymentId,
        lastActivityAt: new Date()
      });
      return existingByRzp;
    }
  }

  // Decrement stock now that payment is verified
  for (const item of waitingCheckout.items) {
    const product = await Product.findById(item.productId);
    if (product) {
      const sizeIndex = product.sizes?.findIndex(s => s.size === item.size);
      if (sizeIndex !== -1) {
        product.sizes[sizeIndex].stock = Math.max(0, product.sizes[sizeIndex].stock - item.quantity);
        product.totalStock = product.sizes.reduce((sum, s) => sum + (s.stock || 0), 0);
        await product.save();
      }
    }
  }

  const orderData = {
    userId: waitingCheckout.userId || undefined,
    orderNumber: `ORD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    items: waitingCheckout.items.map(i => ({
      productId: i.productId,
      name: i.name,
      price: i.price,
      quantity: i.quantity,
      size: i.size,
      color: i.color || ''
    })),
    subtotal: waitingCheckout.subtotal,
    tax: waitingCheckout.tax,
    shipping: waitingCheckout.shipping,
    total: waitingCheckout.total,
    shippingAddress: waitingCheckout.shippingAddress || {},
    paymentMethod: 'razorpay',
    paymentStatus: 'paid',
    status: 'processing',
    paymentId: razorpayPaymentId,
    razorpayOrderId: effectiveRzpOrderId,
    eventId: waitingCheckout.eventId || crypto.randomUUID(),
    fbp: waitingCheckout.fbp || '',
    fbc: waitingCheckout.fbc || '',
    purchaseTracked: false
  };

  const order = new Order(orderData);
  await order.save();

  // Mark this waiting checkout (and any other open waiting checkouts for this user) as converted
  await WaitingCheckout.findByIdAndUpdate(waitingCheckout._id, {
    status: 'converted',
    convertedOrderId: order._id,
    razorpayPaymentId,
    lastActivityAt: new Date()
  });

  if (waitingCheckout.userId) {
    await WaitingCheckout.updateMany(
      { userId: waitingCheckout.userId, _id: { $ne: waitingCheckout._id }, status: { $ne: 'converted' } },
      { $set: { status: 'converted', convertedOrderId: order._id, lastActivityAt: new Date() } }
    );
  }

  const populatedOrder = await Order.findById(order._id)
    .populate('userId', 'email fullName phone')
    .populate('items.productId', 'name images');

  // Fire CAPI Purchase if not already tracked
  if (populatedOrder && !populatedOrder.purchaseTracked) {
    sendCapi({
      eventName: 'Purchase',
      eventId: populatedOrder.eventId || `ord_${populatedOrder._id}`,
      sourceUrl: `https://astroskulture.in/order-confirmation/${populatedOrder._id}`,
      user: {
        email: populatedOrder.userId?.email || waitingCheckout.customer?.email,
        phone: populatedOrder.userId?.phone || populatedOrder.shippingAddress?.phone || waitingCheckout.customer?.phone,
        firstName: populatedOrder.shippingAddress?.fullName?.split(' ')[0],
        lastName: populatedOrder.shippingAddress?.fullName?.split(' ').slice(1).join(' '),
        city: populatedOrder.shippingAddress?.city,
        state: populatedOrder.shippingAddress?.state,
        pincode: populatedOrder.shippingAddress?.postalCode,
        id: populatedOrder.userId?._id?.toString(),
        fbp: populatedOrder.fbp,
        fbc: populatedOrder.fbc
      },
      custom: {
        value: populatedOrder.total,
        order_id: populatedOrder._id.toString(),
        num_items: populatedOrder.items.reduce((s, i) => s + (i.quantity || 1), 0),
        content_type: 'product',
        contents: populatedOrder.items.map(i => ({
          id: `${i.productId?._id || i.productId}_${i.size}`,
          quantity: i.quantity || 1,
          item_price: i.price
        }))
      },
      ip: req ? (req.ip || req.headers['x-forwarded-for']) : undefined,
      userAgent: req ? req.headers['user-agent'] : undefined
    }).catch(err => console.error('[CAPI verify error]', err.message));

    await Order.findByIdAndUpdate(populatedOrder._id, { purchaseTracked: true });
  }

  // Clear abandoned cart reminders for this customer upon verified payment
  const customerPhone = populatedOrder?.userId?.phone || populatedOrder?.shippingAddress?.phone || waitingCheckout.customer?.phone;
  const customerEmail = populatedOrder?.userId?.email || waitingCheckout.customer?.email;
  if (effectiveRzpOrderId || customerPhone || customerEmail) {
    AbandonedCart.updateMany(
      {
        $or: [
          ...(effectiveRzpOrderId ? [{ razorpayOrderId: effectiveRzpOrderId }] : []),
          ...(customerPhone ? [{ 'customer.phone': customerPhone }] : []),
          ...(customerEmail ? [{ 'customer.email': customerEmail }] : [])
        ]
      },
      { $set: { status: 'recovered', recoveredAt: new Date() } }
    ).catch(() => {});
  }

  return populatedOrder;
};

/**
 * Record / update a user who has items in cart or proceeded to checkout before paying.
 * POST /api/payments/waiting-checkout
 */
export const trackWaitingCheckout = async (req, res) => {
  try {
    const {
      waitingCheckoutId,
      sessionKey,
      items,
      shippingAddress,
      customer,
      status: requestedStatus = 'checkout_started'
    } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Cart items are required to track waiting session'
      });
    }

    const { validatedItems, subtotal, tax, shipping, total } = await validateAndPriceCheckoutItems(items, {
      strictStockCheck: false
    });

    const allowedInputStatus = ['in_cart', 'checkout_started', 'cod_waiting'].includes(requestedStatus)
      ? requestedStatus
      : 'checkout_started';

    const userId = req.user?._id || req.user?.id;
    let existing = null;

    if (waitingCheckoutId) {
      existing = await WaitingCheckout.findOne({ _id: waitingCheckoutId, status: { $ne: 'converted' } });
    }
    if (!existing && userId) {
      existing = await WaitingCheckout.findOne({
        userId,
        status: { $ne: 'converted' }
      }).sort({ updatedAt: -1 });
    }

    const customerData = {
      fullName: customer?.fullName || shippingAddress?.fullName || req.user?.fullName || existing?.customer?.fullName || '',
      email: customer?.email || req.user?.email || existing?.customer?.email || '',
      phone: customer?.phone || shippingAddress?.phone || req.user?.phone || existing?.customer?.phone || ''
    };

    if (existing) {
      existing.items = validatedItems;
      existing.subtotal = subtotal;
      existing.tax = tax;
      existing.shipping = shipping;
      existing.total = total;
      existing.customer = customerData;
      if (shippingAddress && Object.keys(shippingAddress).length > 0) {
        existing.shippingAddress = { ...existing.shippingAddress, ...shippingAddress };
      }
      if (sessionKey) existing.sessionKey = sessionKey;

      // Preserve later/more-specific failure stages unless advancing from in_cart -> checkout_started
      if (existing.status === 'in_cart' && allowedInputStatus === 'checkout_started') {
        existing.status = 'checkout_started';
      } else if (allowedInputStatus === 'cod_waiting') {
        existing.status = 'cod_waiting';
      }

      existing.lastActivityAt = new Date();
      await existing.save();

      return res.json({
        success: true,
        data: existing
      });
    }

    const created = await WaitingCheckout.create({
      userId: userId || undefined,
      sessionKey: sessionKey || crypto.randomUUID(),
      customer: customerData,
      items: validatedItems,
      subtotal,
      tax,
      shipping,
      total,
      shippingAddress: shippingAddress || {},
      status: allowedInputStatus,
      lastActivityAt: new Date()
    });

    res.status(201).json({
      success: true,
      data: created
    });
  } catch (error) {
    console.error('Error tracking waiting checkout:', error);
    res.status(400).json({
      success: false,
      message: error.message || 'Failed to record waiting session'
    });
  }
};

/**
 * Remove user's cart-only waiting entry when they manually empty their cart.
 * DELETE /api/payments/waiting-checkout
 */
export const removeWaitingCart = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    if (!userId) {
      return res.json({ success: true });
    }

    await WaitingCheckout.deleteMany({
      userId,
      status: { $in: ['in_cart', 'checkout_started'] },
      razorpayOrderId: { $exists: false }
    });

    res.json({
      success: true,
      message: 'Waiting cart cleared'
    });
  } catch (error) {
    console.error('Error removing waiting cart:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to clear waiting cart'
    });
  }
};

/**
 * Initiate payment gateway checkout WITHOUT creating an Order until payment succeeds.
 * Creates/updates WaitingCheckout + creates Razorpay Order.
 * POST /api/payments/initiate-checkout
 */
export const initiateCheckoutPayment = async (req, res) => {
  try {
    const {
      waitingCheckoutId,
      sessionKey,
      items,
      shippingAddress,
      customer,
      eventId,
      fbp,
      fbc
    } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Cart must contain at least one item'
      });
    }

    const { validatedItems, subtotal, tax, shipping, total } = await validateAndPriceCheckoutItems(items, {
      strictStockCheck: true
    });

    if (total <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Invalid order total'
      });
    }

    const userId = req.user?._id || req.user?.id;
    let waitingCheckout = null;

    if (waitingCheckoutId) {
      waitingCheckout = await WaitingCheckout.findOne({ _id: waitingCheckoutId, status: { $ne: 'converted' } });
    }
    if (!waitingCheckout && userId) {
      waitingCheckout = await WaitingCheckout.findOne({
        userId,
        status: { $ne: 'converted' }
      }).sort({ updatedAt: -1 });
    }

    const customerData = {
      fullName: customer?.fullName || shippingAddress?.fullName || req.user?.fullName || '',
      email: customer?.email || req.user?.email || '',
      phone: customer?.phone || shippingAddress?.phone || req.user?.phone || ''
    };

    if (waitingCheckout) {
      const wasAttempted = ['payment_initiated', 'payment_failed', 'cancelled'].includes(waitingCheckout.status);
      waitingCheckout.items = validatedItems;
      waitingCheckout.subtotal = subtotal;
      waitingCheckout.tax = tax;
      waitingCheckout.shipping = shipping;
      waitingCheckout.total = total;
      waitingCheckout.customer = customerData;
      waitingCheckout.shippingAddress = shippingAddress || waitingCheckout.shippingAddress;
      waitingCheckout.status = 'payment_initiated';
      waitingCheckout.failureReason = '';
      waitingCheckout.attemptCount = wasAttempted ? (waitingCheckout.attemptCount || 1) + 1 : 1;
      waitingCheckout.eventId = eventId || waitingCheckout.eventId || crypto.randomUUID();
      waitingCheckout.fbp = fbp || waitingCheckout.fbp || '';
      waitingCheckout.fbc = fbc || waitingCheckout.fbc || '';
      waitingCheckout.lastActivityAt = new Date();
      if (sessionKey) waitingCheckout.sessionKey = sessionKey;
      await waitingCheckout.save();
    } else {
      waitingCheckout = await WaitingCheckout.create({
        userId: userId || undefined,
        sessionKey: sessionKey || crypto.randomUUID(),
        customer: customerData,
        items: validatedItems,
        subtotal,
        tax,
        shipping,
        total,
        shippingAddress: shippingAddress || {},
        status: 'payment_initiated',
        attemptCount: 1,
        eventId: eventId || crypto.randomUUID(),
        fbp: fbp || '',
        fbc: fbc || '',
        lastActivityAt: new Date()
      });
    }

    const razorpay = getRazorpayInstance();
    const razorpayOrder = await razorpay.orders.create({
      amount: Math.round(total * 100),
      currency: 'INR',
      receipt: `wchk_${waitingCheckout._id.toString().slice(-10)}_${Date.now()}`,
      notes: {
        waitingCheckoutId: waitingCheckout._id.toString(),
        userId: userId ? userId.toString() : '',
        customerEmail: customerData.email
      }
    });

    waitingCheckout.razorpayOrderId = razorpayOrder.id;
    await waitingCheckout.save();

    res.json({
      success: true,
      data: {
        waitingCheckoutId: waitingCheckout._id,
        id: razorpayOrder.id,
        amount: razorpayOrder.amount,
        currency: razorpayOrder.currency,
        receipt: razorpayOrder.receipt,
        total
      }
    });
  } catch (error) {
    console.error('Error initiating checkout payment:', error);

    if (error.message.includes('Razorpay is not configured')) {
      return res.status(500).json({
        success: false,
        message: 'Payment service is not configured',
        error: error.message
      });
    }

    res.status(400).json({
      success: false,
      message: error.message || 'Failed to initiate payment',
      error: error.message
    });
  }
};

export const createRazorpayOrder = async (req, res) => {
  try {
    const { orderId, waitingCheckoutId, amount, currency = 'INR' } = req.body;

    if (waitingCheckoutId) {
      const wc = await WaitingCheckout.findById(waitingCheckoutId);
      if (!wc) {
        return res.status(404).json({ success: false, message: 'Checkout session not found' });
      }
      const razorpay = getRazorpayInstance();
      const razorpayOrder = await razorpay.orders.create({
        amount: Math.round((amount || wc.total) * 100),
        currency,
        receipt: `wchk_${wc._id.toString().slice(-10)}_${Date.now()}`,
        notes: { waitingCheckoutId: wc._id.toString() }
      });
      wc.razorpayOrderId = razorpayOrder.id;
      wc.status = 'payment_initiated';
      wc.lastActivityAt = new Date();
      await wc.save();
      return res.json({
        success: true,
        data: {
          id: razorpayOrder.id,
          amount: razorpayOrder.amount,
          currency: razorpayOrder.currency,
          receipt: razorpayOrder.receipt
        }
      });
    }

    if (!orderId || !amount) {
      return res.status(400).json({
        success: false,
        message: 'Order ID and amount are required'
      });
    }

    const order = await Order.findById(orderId);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    const razorpay = getRazorpayInstance();

    const razorpayOrder = await razorpay.orders.create({
      amount: Math.round(amount * 100),
      currency,
      receipt: `order_${orderId}`,
      notes: {
        orderId,
        orderNumber: order.orderNumber
      }
    });

    await Order.findByIdAndUpdate(
      orderId,
      { razorpayOrderId: razorpayOrder.id }
    );

    res.json({
      success: true,
      data: {
        id: razorpayOrder.id,
        amount: razorpayOrder.amount,
        currency: razorpayOrder.currency,
        receipt: razorpayOrder.receipt
      }
    });
  } catch (error) {
    console.error('Error creating Razorpay order:', error);

    if (error.message.includes('Razorpay is not configured')) {
      return res.status(500).json({
        success: false,
        message: 'Payment service is not configured',
        error: error.message
      });
    }

    res.status(500).json({
      success: false,
      message: 'Failed to create payment order',
      error: error.message
    });
  }
};

export const verifyPayment = async (req, res) => {
  try {
    const {
      waitingCheckoutId,
      orderId,
      razorpayPaymentId,
      razorpayOrderId,
      razorpaySignature
    } = req.body;

    if ((!waitingCheckoutId && !orderId && !razorpayOrderId) || !razorpayPaymentId || !razorpayOrderId || !razorpaySignature) {
      return res.status(400).json({
        success: false,
        message: 'Missing required payment details'
      });
    }

    const body = `${razorpayOrderId}|${razorpayPaymentId}`;
    const expectedSignature = crypto
      .createHmac('sha256', process.env.RAZORPAY_SECRET_KEY)
      .update(body)
      .digest('hex');

    const expectedBuf = Buffer.from(expectedSignature, 'utf8');
    const signatureBuf = Buffer.from(razorpaySignature, 'utf8');

    if (expectedBuf.length !== signatureBuf.length || !crypto.timingSafeEqual(expectedBuf, signatureBuf)) {
      console.warn('❌ Invalid signature for payment:', { waitingCheckoutId, orderId, razorpayOrderId });
      return res.status(400).json({
        success: false,
        message: 'Invalid payment signature - payment verification failed'
      });
    }

    const razorpay = getRazorpayInstance();
    const paymentDetails = await razorpay.payments.fetch(razorpayPaymentId);

    if (paymentDetails.status !== 'captured' && paymentDetails.status !== 'authorized') {
      return res.status(400).json({
        success: false,
        message: `Payment not completed (status: ${paymentDetails.status}). Order was not placed.`
      });
    }

    // 1. Primary Payment-First Flow: find WaitingCheckout and convert to real Order
    let waitingCheckout = null;
    if (waitingCheckoutId) {
      waitingCheckout = await WaitingCheckout.findById(waitingCheckoutId);
    }
    if (!waitingCheckout && razorpayOrderId) {
      waitingCheckout = await WaitingCheckout.findOne({ razorpayOrderId });
    }

    if (waitingCheckout) {
      if (paymentDetails.amount !== Math.round(waitingCheckout.total * 100)) {
        console.error('❌ Amount mismatch for waitingCheckout:', waitingCheckout._id);
        return res.status(400).json({
          success: false,
          message: 'Payment amount does not match checkout total'
        });
      }

      const placedOrder = await convertWaitingCheckoutToOrder(
        waitingCheckout,
        razorpayPaymentId,
        razorpayOrderId,
        req
      );

      console.log('✅ Payment verified & Order created from WaitingCheckout:', placedOrder._id);

      return res.json({
        success: true,
        message: 'Payment verified and order placed successfully',
        data: placedOrder
      });
    }

    // 2. Legacy Fallback: if orderId was supplied for an existing Order document
    if (!orderId) {
      return res.status(404).json({
        success: false,
        message: 'Checkout session not found'
      });
    }

    const order = await Order.findById(orderId);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    if (order.paymentStatus === 'paid') {
      return res.json({
        success: true,
        message: 'Payment already verified',
        data: order
      });
    }

    if (paymentDetails.amount !== Math.round(order.total * 100)) {
      console.error('❌ Amount mismatch for order:', orderId);
      return res.status(400).json({
        success: false,
        message: 'Payment amount does not match order total'
      });
    }

    const updatedOrder = await Order.findByIdAndUpdate(
      orderId,
      {
        paymentStatus: 'paid',
        paymentId: razorpayPaymentId,
        razorpayOrderId: razorpayOrderId,
        status: 'processing',
        updatedAt: Date.now()
      },
      { new: true }
    )
      .populate('userId', 'email fullName phone')
      .populate('items.productId', 'name images');

    if (!updatedOrder) {
      return res.status(404).json({
        success: false,
        message: 'Order not found after update'
      });
    }

    console.log('✅ Payment verified successfully for order:', orderId);

    if (!updatedOrder.purchaseTracked) {
      sendCapi({
        eventName: 'Purchase',
        eventId: updatedOrder.eventId || `ord_${updatedOrder._id}`,
        sourceUrl: `https://astroskulture.in/order-confirmation/${updatedOrder._id}`,
        user: {
          email: updatedOrder.userId?.email || updatedOrder.shippingAddress?.email,
          phone: updatedOrder.userId?.phone || updatedOrder.shippingAddress?.phone,
          firstName: updatedOrder.shippingAddress?.fullName?.split(' ')[0],
          lastName: updatedOrder.shippingAddress?.fullName?.split(' ').slice(1).join(' '),
          city: updatedOrder.shippingAddress?.city,
          state: updatedOrder.shippingAddress?.state,
          pincode: updatedOrder.shippingAddress?.postalCode,
          id: updatedOrder.userId?._id?.toString(),
          fbp: updatedOrder.fbp,
          fbc: updatedOrder.fbc
        },
        custom: {
          value: updatedOrder.total,
          order_id: updatedOrder._id.toString(),
          num_items: updatedOrder.items.reduce((s, i) => s + (i.quantity || 1), 0),
          content_type: 'product',
          contents: updatedOrder.items.map(i => ({
            id: `${i.productId?._id || i.productId}_${i.size}`,
            quantity: i.quantity || 1,
            item_price: i.price
          }))
        },
        ip: req.ip || req.headers['x-forwarded-for'],
        userAgent: req.headers['user-agent']
      }).catch(err => console.error('[CAPI verify error]', err.message));

      await Order.findByIdAndUpdate(updatedOrder._id, { purchaseTracked: true });
    }

    const customerPhone = updatedOrder.userId?.phone || updatedOrder.shippingAddress?.phone;
    const customerEmail = updatedOrder.userId?.email || updatedOrder.shippingAddress?.email;
    if (razorpayOrderId || customerPhone || customerEmail) {
      AbandonedCart.updateMany(
        {
          $or: [
            ...(razorpayOrderId ? [{ razorpayOrderId }] : []),
            ...(customerPhone ? [{ 'customer.phone': customerPhone }] : []),
            ...(customerEmail ? [{ 'customer.email': customerEmail }] : [])
          ]
        },
        { $set: { status: 'recovered', recoveredAt: new Date() } }
      ).catch(() => {});
    }

    res.json({
      success: true,
      message: 'Payment verified successfully',
      data: updatedOrder
    });
  } catch (error) {
    console.error('Error verifying payment:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to verify payment',
      error: error.message
    });
  }
};

export const handlePaymentFailure = async (req, res) => {
  try {
    const {
      waitingCheckoutId,
      orderId,
      razorpayOrderId,
      razorpayPaymentId,
      status = 'payment_failed',
      reason
    } = req.body;

    // 1. Update WaitingCheckout record WITHOUT placing any Order
    let waitingCheckout = null;
    if (waitingCheckoutId) {
      waitingCheckout = await WaitingCheckout.findById(waitingCheckoutId);
    } else if (razorpayOrderId) {
      waitingCheckout = await WaitingCheckout.findOne({ razorpayOrderId });
    }

    if (waitingCheckout) {
      if (waitingCheckout.status !== 'converted') {
        waitingCheckout.status = status === 'cancelled' ? 'cancelled' : 'payment_failed';
        waitingCheckout.failureReason = reason || (status === 'cancelled' ? 'User closed payment window' : 'Payment failed');
        if (razorpayPaymentId) {
          waitingCheckout.razorpayPaymentId = razorpayPaymentId;
        }
        waitingCheckout.lastActivityAt = new Date();
        await waitingCheckout.save();
      }

      console.log(`⚠️ Checkout ${waitingCheckout.status} recorded for WaitingCheckout:`, waitingCheckout._id, 'Reason:', reason);

      return res.json({
        success: true,
        message: 'Payment did not complete; order was not placed and user remains in waiting list.',
        data: waitingCheckout
      });
    }

    // 2. Legacy fallback for pre-existing orders only
    if (!orderId) {
      return res.status(400).json({
        success: false,
        message: 'Checkout ID or Order ID is required'
      });
    }

    const order = await Order.findById(orderId);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    if (order.paymentStatus === 'paid') {
      return res.status(400).json({
        success: false,
        message: 'Cannot mark as failed - payment already processed'
      });
    }

    await Order.findByIdAndUpdate(
      orderId,
      {
        paymentStatus: 'failed',
        paymentId: razorpayPaymentId || null,
        status: 'cancelled',
        updatedAt: Date.now()
      },
      { new: true }
    );

    console.log('❌ Payment failure recorded for legacy order:', orderId, 'Reason:', reason);

    for (const item of order.items) {
      const product = await Product.findById(item.productId);
      if (product) {
        const sizeIndex = product.sizes?.findIndex(s => s.size === item.size);
        if (sizeIndex !== -1) {
          product.sizes[sizeIndex].stock += item.quantity;
          product.totalStock = product.sizes.reduce((sum, s) => sum + (s.stock || 0), 0);
          await product.save();
        }
      }
    }

    const updatedOrder = await Order.findById(orderId);

    res.json({
      success: true,
      message: 'Payment failure recorded and stock restored',
      data: updatedOrder
    });
  } catch (error) {
    console.error('Error handling payment failure:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to record payment failure',
      error: error.message
    });
  }
};

export const handlePaymentWebhook = async (req, res) => {
  try {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || process.env.RAZORPAY_SECRET_KEY;
    const signature = req.headers['x-razorpay-signature'];
    const body = req.rawBody || JSON.stringify(req.body);

    if (!signature || !webhookSecret) {
      console.warn('❌ Missing webhook signature or secret');
      return res.status(401).json({
        success: false,
        message: 'Invalid webhook'
      });
    }

    const expectedSignature = crypto
      .createHmac('sha256', webhookSecret)
      .update(body)
      .digest('hex');

    const expectedBuf = Buffer.from(expectedSignature, 'utf8');
    const signatureBuf = Buffer.from(signature, 'utf8');

    if (expectedBuf.length !== signatureBuf.length || !crypto.timingSafeEqual(expectedBuf, signatureBuf)) {
      console.warn('❌ Invalid webhook signature - mismatch');
      return res.status(401).json({
        success: false,
        message: 'Invalid webhook signature'
      });
    }

    const { event, payload } = req.body;

    if (!event || !payload) {
      console.warn('❌ Webhook missing event or payload');
      return res.status(400).json({
        success: false,
        message: 'Invalid webhook payload'
      });
    }

    const paymentEntity = payload.payment?.entity;

    if (!paymentEntity) {
      console.warn('❌ Webhook missing payment entity');
      return res.status(400).json({
        success: false,
        message: 'Missing payment details'
      });
    }

    const razorpayOrderId = paymentEntity.order_id;
    const razorpayPaymentId = paymentEntity.id;
    const paymentStatusRaw = paymentEntity.status;

    if (!razorpayOrderId || !razorpayPaymentId) {
      console.warn('❌ Incomplete webhook payment data:', { razorpayOrderId, razorpayPaymentId });
      return res.status(400).json({
        success: false,
        message: 'Incomplete payment data'
      });
    }

    let paymentStatus = 'pending';
    if (paymentStatusRaw === 'captured' || event === 'payment.authorized') {
      paymentStatus = 'paid';
    } else if (paymentStatusRaw === 'failed' || event === 'payment.failed') {
      paymentStatus = 'failed';
    }

    // Check existing Order first
    const order = await Order.findOne({ razorpayOrderId });

    if (!order) {
      // Check WaitingCheckout for our Payment-First flow
      const waitingCheckout = await WaitingCheckout.findOne({ razorpayOrderId });

      if (!waitingCheckout) {
        console.warn('⚠️  Neither Order nor WaitingCheckout found for webhook:', razorpayOrderId);
        return res.status(200).json({
          success: true,
          message: 'Webhook received - record not found in DB'
        });
      }

      if (paymentStatus === 'paid') {
        const createdOrder = await convertWaitingCheckoutToOrder(
          waitingCheckout,
          razorpayPaymentId,
          razorpayOrderId,
          req
        );
        console.log('✅ Webhook converted WaitingCheckout to paid Order:', createdOrder._id);
        return res.status(200).json({
          success: true,
          message: 'Webhook verified payment and created order',
          data: createdOrder
        });
      }

      if (paymentStatus === 'failed' && waitingCheckout.status !== 'converted') {
        waitingCheckout.status = 'payment_failed';
        waitingCheckout.razorpayPaymentId = razorpayPaymentId;
        waitingCheckout.failureReason = paymentEntity.error_description || paymentEntity.error_reason || 'Payment failed at gateway';
        waitingCheckout.lastActivityAt = new Date();
        await waitingCheckout.save();
        console.log('⚠️ Webhook recorded payment_failed on WaitingCheckout (no Order placed):', waitingCheckout._id);
      }

      return res.status(200).json({
        success: true,
        message: 'Webhook processed for waiting checkout'
      });
    }

    if (order.paymentStatus === 'paid' && paymentStatus === 'paid') {
      console.log('ℹ️  Duplicate webhook received for paid order:', razorpayOrderId);
      return res.status(200).json({
        success: true,
        message: 'Webhook already processed'
      });
    }

    const updatedOrder = await Order.findOneAndUpdate(
      { razorpayOrderId },
      {
        paymentStatus,
        paymentId: razorpayPaymentId,
        status: paymentStatus === 'paid' ? 'processing' : 'pending',
        updatedAt: Date.now()
      },
      { new: true }
    )
      .populate('userId', 'email fullName')
      .populate('items.productId', 'name');

    if (paymentStatus === 'paid' && !updatedOrder.purchaseTracked) {
      sendCapi({
        eventName: 'Purchase',
        eventId: updatedOrder.eventId || `ord_${updatedOrder._id}`,
        sourceUrl: `https://astroskulture.in/order-confirmation/${updatedOrder._id}`,
        user: {
          email: updatedOrder.userId?.email || updatedOrder.shippingAddress?.email,
          phone: updatedOrder.userId?.phone || updatedOrder.shippingAddress?.phone,
          firstName: updatedOrder.shippingAddress?.fullName?.split(' ')[0],
          lastName: updatedOrder.shippingAddress?.fullName?.split(' ').slice(1).join(' '),
          city: updatedOrder.shippingAddress?.city,
          state: updatedOrder.shippingAddress?.state,
          pincode: updatedOrder.shippingAddress?.postalCode,
          id: updatedOrder.userId?._id?.toString(),
          fbp: updatedOrder.fbp,
          fbc: updatedOrder.fbc
        },
        custom: {
          value: updatedOrder.total,
          order_id: updatedOrder._id.toString(),
          num_items: updatedOrder.items.reduce((s, i) => s + (i.quantity || 1), 0),
          content_type: 'product',
          contents: updatedOrder.items.map(i => ({
            id: `${i.productId?._id || i.productId}_${i.size}`,
            quantity: i.quantity || 1,
            item_price: i.price
          }))
        },
        ip: req.ip || req.headers['x-forwarded-for'],
        userAgent: req.headers['user-agent']
      }).catch(err => console.error('[CAPI webhook error]', err.message));

      await Order.findByIdAndUpdate(updatedOrder._id, { purchaseTracked: true });
    }

    if (paymentStatus === 'paid') {
      const customerPhone = updatedOrder.userId?.phone || updatedOrder.shippingAddress?.phone;
      const customerEmail = updatedOrder.userId?.email || updatedOrder.shippingAddress?.email;
      if (razorpayOrderId || customerPhone || customerEmail) {
        AbandonedCart.updateMany(
          {
            $or: [
              ...(razorpayOrderId ? [{ razorpayOrderId }] : []),
              ...(customerPhone ? [{ 'customer.phone': customerPhone }] : []),
              ...(customerEmail ? [{ 'customer.email': customerEmail }] : [])
            ]
          },
          { $set: { status: 'recovered', recoveredAt: new Date() } }
        ).catch(() => {});
      }
    }

    res.status(200).json({
      success: true,
      message: 'Webhook processed successfully',
      data: updatedOrder
    });
  } catch (error) {
    console.error('❌ Error processing webhook:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to process webhook',
      error: error.message
    });
  }
};

export const getPaymentDetails = async (req, res) => {
  try {
    const { paymentId } = req.params;

    if (!paymentId) {
      return res.status(400).json({
        success: false,
        message: 'Payment ID is required'
      });
    }

    const razorpay = getRazorpayInstance();
    const payment = await razorpay.payments.fetch(paymentId);

    res.json({
      success: true,
      data: {
        id: payment.id,
        amount: payment.amount,
        currency: payment.currency,
        status: payment.status,
        method: payment.method,
        email: payment.email,
        contact: payment.contact,
        description: payment.description,
        fee: payment.fee,
        tax: payment.tax,
        receiptId: payment.receipt,
        createdAt: payment.created_at
      }
    });
  } catch (error) {
    console.error('Error fetching payment details:', error);

    if (error.message.includes('Razorpay is not configured')) {
      return res.status(500).json({
        success: false,
        message: 'Payment service is not configured',
        error: error.message
      });
    }

    res.status(500).json({
      success: false,
      message: 'Failed to fetch payment details',
      error: error.message
    });
  }
};

export const syncPendingOrders = async (req, res) => {
  try {
    console.log('🔄 Starting manual synchronization of pending orders & waiting checkouts...');

    const razorpay = getRazorpayInstance();
    let updatedCount = 0;
    const results = [];

    // 1. Check WaitingCheckouts that have a razorpayOrderId
    const waitingWithRzp = await WaitingCheckout.find({
      status: { $in: ['payment_initiated', 'payment_failed', 'cancelled'] },
      razorpayOrderId: { $exists: true, $ne: null }
    });

    for (const wc of waitingWithRzp) {
      try {
        const payments = await razorpay.orders.fetchPayments(wc.razorpayOrderId);
        const successfulPayment = payments.items.find(p =>
          p.status === 'captured' || p.status === 'authorized'
        );

        if (successfulPayment) {
          const newOrder = await convertWaitingCheckoutToOrder(wc, successfulPayment.id, wc.razorpayOrderId, req);
          updatedCount++;
          results.push({
            waitingCheckoutId: wc._id,
            orderNumber: newOrder.orderNumber,
            status: 'converted to paid order',
            razorpayPaymentId: successfulPayment.id
          });
        }
        await new Promise(resolve => setTimeout(resolve, 200));
      } catch (err) {
        console.error(`❌ Error syncing waiting checkout ${wc._id}:`, err.message);
      }
    }

    // 2. Legacy pending orders sync
    const pendingOrders = await Order.find({
      paymentStatus: 'pending',
      status: 'pending',
      razorpayOrderId: { $exists: true, $ne: null }
    });

    for (const order of pendingOrders) {
      try {
        const payments = await razorpay.orders.fetchPayments(order.razorpayOrderId);
        const successfulPayment = payments.items.find(p =>
          p.status === 'captured' || p.status === 'authorized'
        );

        if (successfulPayment) {
          await Order.findByIdAndUpdate(order._id, {
            paymentStatus: 'paid',
            paymentId: successfulPayment.id,
            status: 'processing',
            updatedAt: Date.now()
          });

          updatedCount++;
          results.push({
            orderNumber: order.orderNumber,
            status: 'updated',
            razorpayPaymentId: successfulPayment.id
          });
        }

        await new Promise(resolve => setTimeout(resolve, 200));
      } catch (err) {
        console.error(`❌ Error syncing order ${order.orderNumber}:`, err.message);
        results.push({
          orderNumber: order.orderNumber,
          status: 'error',
          error: err.message
        });
      }
    }

    res.json({
      success: true,
      message: `Sync complete. ${updatedCount} orders were updated to 'paid'.`,
      data: {
        syncedCount: pendingOrders.length + waitingWithRzp.length,
        updatedCount,
        details: results
      }
    });

  } catch (error) {
    console.error('❌ Global error in syncPendingOrders:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to synchronize pending orders',
      error: error.message
    });
  }
};
