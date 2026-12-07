import mongoose from 'mongoose';

const waitingCheckoutItemSchema = new mongoose.Schema({
  productId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Product',
    required: true
  },
  name: String,
  price: Number,
  quantity: {
    type: Number,
    required: true,
    min: 1
  },
  size: String,
  color: String,
  image: String
});

const waitingCheckoutSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      index: true
    },
    sessionKey: {
      type: String,
      index: true
    },
    customer: {
      fullName: { type: String, default: '' },
      email: { type: String, default: '' },
      phone: { type: String, default: '' }
    },
    items: [waitingCheckoutItemSchema],
    subtotal: {
      type: Number,
      default: 0,
      min: 0
    },
    tax: {
      type: Number,
      default: 0
    },
    shipping: {
      type: Number,
      default: 0
    },
    total: {
      type: Number,
      default: 0,
      min: 0
    },
    shippingAddress: {
      fullName: String,
      flatHouseNumber: String,
      areaStreetSector: String,
      landmark: String,
      address: String,
      city: String,
      state: String,
      postalCode: String,
      country: { type: String, default: 'India' },
      phone: String
    },
    razorpayOrderId: {
      type: String,
      index: true,
      sparse: true
    },
    razorpayPaymentId: String,
    status: {
      type: String,
      enum: ['in_cart', 'checkout_started', 'payment_initiated', 'payment_failed', 'cancelled', 'cod_waiting', 'converted'],
      default: 'in_cart',
      index: true
    },
    failureReason: {
      type: String,
      default: ''
    },
    attemptCount: {
      type: Number,
      default: 1
    },
    eventId: String,
    fbp: String,
    fbc: String,
    convertedOrderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order'
    },
    lastActivityAt: {
      type: Date,
      default: Date.now,
      index: true
    }
  },
  {
    timestamps: true
  }
);

waitingCheckoutSchema.index({ userId: 1, status: 1, updatedAt: -1 });
waitingCheckoutSchema.index({ status: 1, lastActivityAt: -1 });

export default mongoose.model('WaitingCheckout', waitingCheckoutSchema);
