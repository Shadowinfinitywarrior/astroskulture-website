import { useState, useEffect } from "react";
import { useCart } from "../contexts/CartContext";
import { useAuth } from "../contexts/AuthContext";
import { apiService } from "../lib/mongodb";
import { trackEcommerce, getCookie } from "../lib/analytics";

interface AppSettings {
  gstPercentage: number;
  gstEnabled: boolean;
  shippingFee: number;
  shippingEnabled: boolean;
  freeShippingAbove: number;
}

interface CheckoutForm {
  email: string;
  fullName: string;
  phone: string;
  flatHouseNumber: string;
  areaStreetSector: string;
  landmark: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  saveAddress: boolean;
}

interface RazorpayCheckout {
  key_id: string;
  order_id: string;
  name: string;
  description: string;
  amount: number;
  currency: string;
  email: string;
  contact: string;
  handler: (response: any) => void;
  prefill: {
    name: string;
    email: string;
    contact: string;
  };
  theme: {
    color: string;
  };
  modal: {
    ondismiss: () => void;
  };
}

declare global {
  interface Window {
    Razorpay: any;
  }
}

export function CheckoutPage({ onNavigate }: { onNavigate: (path: string, params?: any) => void }) {
  const { items, clearCart, cartTotal } = useCart();
  const { user, addAddress } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedAddress, setSelectedAddress] = useState < string > ("new");
  const [razorpayKeyId, setRazorpayKeyId] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<'razorpay' | 'cod'>('razorpay');
  const [settings, setSettings] = useState < AppSettings > ({
    gstPercentage: 18,
    gstEnabled: true,
    shippingFee: 0,
    shippingEnabled: true,
    freeShippingAbove: 999,
  });

  const [formData, setFormData] = useState < CheckoutForm > ({
    email: user?.email || "",
    fullName: user?.fullName || "",
    phone: user?.phone || "",
    flatHouseNumber: "",
    areaStreetSector: "",
    landmark: "",
    address: "",
    city: "",
    state: "",
    postalCode: "",
    country: "India",
    saveAddress: true
  });

  useEffect(() => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    document.body.appendChild(script);

    const keyId = import.meta.env.VITE_RAZORPAY_KEY_ID;
    if (keyId) {
      setRazorpayKeyId(keyId);
    } else {
      console.warn('Razorpay Key ID not configured');
    }

    loadSettings();

    // TRK-05: Track InitiateCheckout / begin_checkout
    if (items.length > 0) {
      trackEcommerce(
        'begin_checkout',
        items.map(i => ({
          id: `${i.productId}_${i.size}`,
          groupId: i.productId,
          name: i.name,
          price: i.discountPrice || i.price,
          quantity: i.quantity,
          variant: i.size,
        })),
        { value: cartTotal, contentType: 'product' }
      );
    }

    return () => {
      document.body.removeChild(script);
    };
  }, []);

  const loadSettings = async () => {
    try {
      const result = await apiService.getSettings();
      if (result.success) {
        setSettings(result.data);
      }
    } catch (err) {
      console.error('Failed to load settings:', err);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? (e.target as HTMLInputElement).checked : value
    }));
  };

  const handleAddressSelect = (addressId: string) => {
    if (addressId === "new") {
      setSelectedAddress("new");
      setFormData(prev => ({
        ...prev,
        flatHouseNumber: "",
        areaStreetSector: "",
        landmark: "",
        address: "",
        city: "",
        state: "",
        postalCode: "",
        country: "India"
      }));
    } else {
      setSelectedAddress(addressId);
      const address = user?.addresses.find(addr => addr._id === addressId);
      if (address) {
        setFormData(prev => ({
          ...prev,
          fullName: address.fullName,
          flatHouseNumber: (address as any).flatHouseNumber || "",
          areaStreetSector: (address as any).areaStreetSector || "",
          landmark: (address as any).landmark || "",
          address: address.address,
          city: address.city,
          state: address.state,
          postalCode: address.postalCode,
          country: address.country
        }));
      }
    }
  };

  const handlePaymentSuccess = async (response: any) => {
    try {
      setLoading(true);
      setError("");

      const orderId = localStorage.getItem('currentOrderId');
      if (!orderId) {
        throw new Error('Order ID not found. Please refresh and try again.');
      }

      if (!response.razorpay_payment_id || !response.razorpay_order_id || !response.razorpay_signature) {
        throw new Error('Invalid payment response from Razorpay');
      }

      console.log('🔄 Verifying payment...', { orderId, paymentId: response.razorpay_payment_id });

      const verifyResult = await apiService.verifyPayment({
        orderId,
        razorpayPaymentId: response.razorpay_payment_id,
        razorpayOrderId: response.razorpay_order_id,
        razorpaySignature: response.razorpay_signature
      });

      if (verifyResult.success) {
        console.log('✅ Payment verified successfully');
        localStorage.removeItem('currentOrderId');
        clearCart();
        onNavigate('order-confirmation', { orderId });
      } else {
        throw new Error(verifyResult.message || 'Payment verification failed on server');
      }
    } catch (err) {
      console.error('❌ Payment verification error:', err);
      const errorMessage = err instanceof Error ? err.message : 'Payment verification failed. Please contact support.';
      setError(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  const handlePaymentFailure = async (error: any) => {
    try {
      console.error('❌ Payment failed:', error);
      const orderId = localStorage.getItem('currentOrderId');
      if (orderId) {
        await apiService.recordPaymentFailure({
          orderId,
          razorpayPaymentId: error?.razorpay_payment_id || null,
          reason: error?.reason || error?.description || 'Unknown error'
        });
        localStorage.removeItem('currentOrderId');
      }
    } catch (err) {
      console.error('Error recording payment failure:', err);
    }
    setError(error?.description || 'Payment failed. Please try again.');
  };

  const validateForm = (): string | null => {
    if (!formData.fullName?.trim()) return 'Full name is required';
    if (!formData.email?.trim()) return 'Email is required';
    if (!formData.phone?.trim()) return 'Phone number is required';
    if (!/^\d{10}$/.test(formData.phone)) return 'Phone number must be 10 digits';
    if (!formData.address?.trim()) return 'Street address is required';
    if (!formData.city?.trim()) return 'City is required';
    if (!formData.state?.trim()) return 'State is required';
    if (!formData.postalCode?.trim()) return 'Postal code is required';
    if (!/^\d{6}$/.test(formData.postalCode)) return 'Postal code must be 6 digits';
    if (!formData.country?.trim()) return 'Country is required';
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");

    try {
      const validationError = validateForm();
      if (validationError) {
        throw new Error(validationError);
      }

      if (paymentMethod === 'razorpay' && !razorpayKeyId) {
        throw new Error('Razorpay is not configured. Please choose Cash on Delivery or contact support.');
      }

      let tax = 0;
      let shipping = 0;

      if (settings.gstEnabled) {
        tax = items.reduce((sum, item) => {
          if (item.gstApplicable === false) {
            return sum;
          }
          const itemSubtotal = (item.discountPrice || item.price) * item.quantity;
          const itemGst = Math.round(itemSubtotal * ((item.gstPercentage || settings.gstPercentage) / 100));
          return sum + itemGst;
        }, 0);
      }

      if (settings.shippingEnabled) {
        shipping = cartTotal >= settings.freeShippingAbove ? 0 : settings.shippingFee;
      }

      const total = cartTotal + tax + shipping;

      const eventId = crypto.randomUUID();

      const orderData = {
        items: items.map(item => ({
          productId: item.productId,
          name: item.name,
          price: item.discountPrice || item.price,
          quantity: item.quantity,
          size: item.size,
          color: item.color
        })),
        subtotal: cartTotal,
        tax,
        shipping,
        total,
        shippingAddress: {
          fullName: formData.fullName,
          flatHouseNumber: formData.flatHouseNumber,
          areaStreetSector: formData.areaStreetSector,
          landmark: formData.landmark,
          address: formData.address,
          city: formData.city,
          state: formData.state,
          postalCode: formData.postalCode,
          country: formData.country,
          phone: formData.phone
        },
        paymentMethod,
        paymentStatus: 'pending' as const,
        eventId,
        fbp: getCookie('_fbp'),
        fbc: getCookie('_fbc')
      };

      console.log('📦 Creating order...');
      const orderResponse = await apiService.createOrder(orderData);

      if (!orderResponse.success) {
        throw new Error(orderResponse.message || 'Failed to create order');
      }

      const orderId = orderResponse.data._id;
      localStorage.setItem('currentOrderId', orderId);
      console.log('✅ Order created:', orderId);

      // Handle Cash on Delivery (COD) Order Flow
      if (paymentMethod === 'cod') {
        if (formData.saveAddress && user) {
          try {
            await addAddress({
              fullName: formData.fullName,
              flatHouseNumber: formData.flatHouseNumber,
              areaStreetSector: formData.areaStreetSector,
              landmark: formData.landmark,
              address: formData.address,
              city: formData.city,
              state: formData.state,
              postalCode: formData.postalCode,
              country: formData.country,
              phone: formData.phone,
              isDefault: false
            });
          } catch (addrErr) {
            console.warn('Could not auto-save address:', addrErr);
          }
        }

        clearCart();
        trackEcommerce('purchase', items.map(item => ({
          id: `${item.productId}_${item.size}`,
          groupId: item.productId,
          name: item.name,
          price: item.discountPrice || item.price,
          quantity: item.quantity,
          variant: item.size
        })), {
          transactionId: orderResponse.data.orderNumber,
          value: total,
          currency: 'INR'
        });

        setLoading(false);
        onNavigate('order-confirmation', { orderId });
        return;
      }

      console.log('🔗 Creating Razorpay payment order...');
      const paymentOrderData = await apiService.createPaymentOrder({
        orderId,
        amount: total,
        currency: 'INR'
      });

      if (!paymentOrderData.success) {
        throw new Error(paymentOrderData.message || 'Failed to create payment order');
      }

      console.log('✅ Payment order created:', paymentOrderData.data.id);

      const options: RazorpayCheckout = {
        key_id: razorpayKeyId,
        order_id: paymentOrderData.data.id,
        name: 'Astro Skulture',
        description: `Order #${orderResponse.data.orderNumber}`,
        amount: paymentOrderData.data.amount,
        currency: paymentOrderData.data.currency,
        email: formData.email,
        contact: formData.phone,
        handler: handlePaymentSuccess,
        prefill: {
          name: formData.fullName,
          email: formData.email,
          contact: formData.phone
        },
        theme: {
          color: '#ef4444'
        },
        modal: {
          ondismiss: () => {
            setLoading(false);
            setError("Payment cancelled");
          }
        }
      };

      const razorpay = new window.Razorpay(options);
      razorpay.on('payment.failed', handlePaymentFailure);

      // TRK-05: Track AddPaymentInfo when Razorpay modal opens
      trackEcommerce(
        'add_payment_info',
        items.map(i => ({
          id: `${i.productId}_${i.size}`,
          groupId: i.productId,
          name: i.name,
          price: i.discountPrice || i.price,
          quantity: i.quantity,
          variant: i.size,
        })),
        { value: total, eventId, contentType: 'product' }
      );

      razorpay.open();

      if (formData.saveAddress && user && selectedAddress === "new") {
        try {
          await addAddress({
            fullName: formData.fullName,
            flatHouseNumber: formData.flatHouseNumber,
            areaStreetSector: formData.areaStreetSector,
            landmark: formData.landmark,
            address: formData.address,
            city: formData.city,
            state: formData.state,
            postalCode: formData.postalCode,
            country: formData.country,
            isDefault: user.addresses.length === 0
          } as any);
        } catch (addrError) {
          console.warn('Failed to save address:', addrError);
        }
      }
    } catch (err) {
      console.error('Checkout error:', err);
      setError(err instanceof Error ? err.message : 'Failed to process order');
      localStorage.removeItem('currentOrderId');
    } finally {
      setLoading(false);
    }
  };

  let shippingCost = 0;
  let tax = 0;

  if (settings.gstEnabled) {
    tax = items.reduce((sum, item) => {
      if (item.gstApplicable === false) {
        return sum;
      }
      const itemSubtotal = (item.discountPrice || item.price) * item.quantity;
      const itemGst = Math.round(itemSubtotal * ((item.gstPercentage || settings.gstPercentage) / 100));
      return sum + itemGst;
    }, 0);
  }

  if (settings.shippingEnabled) {
    shippingCost = cartTotal >= settings.freeShippingAbove ? 0 : settings.shippingFee;
  }

  const finalTotal = cartTotal + tax + shippingCost;

  if (items.length === 0) {
    return (
      <div className="min-h-screen bg-gray-50 py-8">
        <div className="max-w-2xl mx-auto px-4">
          <div className="text-center">
            <h1 className="text-2xl font-bold text-gray-900 mb-4">Your cart is empty</h1>
            <button
              onClick={() => onNavigate('shop')}
              className="bg-gray-900 text-white px-6 py-2.5 rounded-xl hover:bg-black font-semibold text-sm transition-all shadow-xs"
            >
              Continue Shopping
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="max-w-4xl mx-auto px-4">
        <h1 className="text-3xl font-bold text-gray-900 mb-8">Checkout</h1>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg mb-6">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Checkout Form or Login Prompt */}
          {!user ? (
            <div className="bg-white rounded-lg shadow-sm p-6">
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <h2 className="text-2xl font-bold text-gray-900 mb-4">Login Required</h2>
                <p className="text-gray-600 mb-6">Please log in to complete your purchase</p>
                <button
                  onClick={() => onNavigate('login')}
                  className="bg-blue-600 text-white px-8 py-3 rounded-lg hover:bg-blue-700 mb-4 font-medium"
                >
                  Log In
                </button>
                <p className="text-sm text-gray-600 mb-2">Don't have an account?</p>
                <button
                  onClick={() => onNavigate('register')}
                  className="text-blue-600 hover:text-blue-700 font-medium underline"
                >
                  Sign Up Here
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-lg shadow-sm p-6">
              <h2 className="text-xl font-semibold mb-6">Shipping Information</h2>

              {user && user.addresses.length > 0 && (
                <div className="mb-6">
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Select Address
                  </label>
                  <select
                    value={selectedAddress}
                    onChange={(e) => handleAddressSelect(e.target.value)}
                    className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500"
                  >
                    <option value="new">Add New Address</option>
                    {user.addresses.map((address) => (
                      <option key={address._id} value={address._id}>
                        {address.fullName} - {address.city}, {address.state}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    name="email"
                    value={formData.email}
                    onChange={handleInputChange}
                    required
                    className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    name="fullName"
                    value={formData.fullName}
                    onChange={handleInputChange}
                    required
                    className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="tel"
                    name="phone"
                    value={formData.phone}
                    onChange={handleInputChange}
                    required
                    className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Flat, House no., Building, Company, Apartment
                  </label>
                  <input
                    type="text"
                    name="flatHouseNumber"
                    value={formData.flatHouseNumber}
                    onChange={handleInputChange}
                    placeholder="e.g., 21c/144b North"
                    className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Area, Street, Sector, Village
                  </label>
                  <input
                    type="text"
                    name="areaStreetSector"
                    value={formData.areaStreetSector}
                    onChange={handleInputChange}
                    placeholder="e.g., Kennedy Street"
                    className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Landmark
                  </label>
                  <input
                    type="text"
                    name="landmark"
                    value={formData.landmark}
                    onChange={handleInputChange}
                    placeholder="e.g., Near CSI Church"
                    className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Street Address
                  </label>
                  <input
                    type="text"
                    name="address"
                    value={formData.address}
                    onChange={handleInputChange}
                    className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      City
                    </label>
                    <input
                      type="text"
                      name="city"
                      value={formData.city}
                      onChange={handleInputChange}
                      required
                      className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      State
                    </label>
                    <input
                      type="text"
                      name="state"
                      value={formData.state}
                      onChange={handleInputChange}
                      required
                      className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Postal Code
                    </label>
                    <input
                      type="text"
                      name="postalCode"
                      value={formData.postalCode}
                      onChange={handleInputChange}
                      required
                      className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Country
                    </label>
                    <input
                      type="text"
                      name="country"
                      value={formData.country}
                      onChange={handleInputChange}
                      required
                      className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-red-500"
                    />
                  </div>
                </div>

                {user && (
                  <div className="flex items-center">
                    <input
                      type="checkbox"
                      name="saveAddress"
                      checked={formData.saveAddress}
                      onChange={handleInputChange}
                      className="h-4 w-4 text-red-600 focus:ring-red-500 border-gray-300 rounded"
                    />
                    <label className="ml-2 text-sm text-gray-700">
                      Save this address for future orders
                    </label>
                  </div>
                )}

                {/* Payment Method Selector */}
                <div className="pt-2">
                  <label className="block text-sm font-bold text-gray-900 mb-2">
                    Payment Method
                  </label>
                  <div className="space-y-2.5">
                    {/* Online Payment (Razorpay) */}
                    <label 
                      className={`flex items-start p-3.5 border rounded-xl cursor-pointer transition-all ${
                        paymentMethod === 'razorpay'
                          ? 'border-red-600 bg-red-50/40 ring-1 ring-red-600'
                          : 'border-gray-200 hover:border-gray-300 bg-white opacity-80'
                      }`}
                    >
                      <input
                        type="radio"
                        name="paymentMethod"
                        value="razorpay"
                        checked={paymentMethod === 'razorpay'}
                        onChange={() => setPaymentMethod('razorpay')}
                        className="mt-1 w-4 h-4 text-red-600 accent-red-600"
                      />
                      <div className="ml-3 flex-1">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-sm text-gray-900">Online Payment (Prepaid Gateway)</span>
                          {paymentMethod === 'razorpay' ? (
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">
                              Gateway Enabled
                            </span>
                          ) : (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">
                              Gateway Disabled
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-gray-500 mt-0.5">
                          {paymentMethod === 'razorpay'
                            ? "Instant checkout via UPI (GPay, PhonePe, Paytm), Cards, NetBanking. Cash on Delivery is disabled."
                            : "Pay via UPI, Cards, NetBanking. (Switch here to enable online payment gateway)."}
                        </p>
                      </div>
                    </label>

                    {/* Cash on Delivery (COD) */}
                    <label 
                      className={`flex items-start p-3.5 border rounded-xl cursor-pointer transition-all ${
                        paymentMethod === 'cod'
                          ? 'border-red-600 bg-red-50/40 ring-1 ring-red-600'
                          : 'border-gray-200 hover:border-gray-300 bg-white opacity-80'
                      }`}
                    >
                      <input
                        type="radio"
                        name="paymentMethod"
                        value="cod"
                        checked={paymentMethod === 'cod'}
                        onChange={() => setPaymentMethod('cod')}
                        className="mt-1 w-4 h-4 text-red-600 accent-red-600"
                      />
                      <div className="ml-3 flex-1">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-sm text-gray-900">Cash on Delivery (COD)</span>
                          {paymentMethod === 'cod' ? (
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                              COD Enabled (Gateway Disabled)
                            </span>
                          ) : (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">
                              COD Disabled
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-gray-500 mt-0.5">
                          {paymentMethod === 'cod'
                            ? "Online payment gateway is completely bypassed & disabled. Pay cash or UPI directly to delivery courier upon arrival."
                            : "Pay upon delivery. (Switch here to disable payment gateway and choose COD)."}
                        </p>
                      </div>
                    </label>
                  </div>
                </div>

                {/* Mutual Exclusivity Status Note */}
                {paymentMethod === 'cod' ? (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 flex items-start gap-2">
                    <span className="font-bold text-amber-800 flex-shrink-0">COD Active:</span>
                    <span>Payment gateway is disabled. You do not need to pay anything online now. Pay <strong>₹{finalTotal}</strong> directly upon parcel arrival.</span>
                  </div>
                ) : (
                  <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-900 flex items-start gap-2">
                    <span className="font-bold text-blue-800 flex-shrink-0">Prepaid Active:</span>
                    <span>Cash on Delivery is disabled. Proceed to pay <strong>₹{finalTotal}</strong> securely through the Razorpay payment gateway.</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-gray-950 hover:bg-black text-white font-bold py-3.5 px-4 rounded-xl shadow-md transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {loading 
                    ? "Processing..." 
                    : paymentMethod === 'cod'
                      ? `Place Cash on Delivery Order (Pay ₹${finalTotal} on Delivery)`
                      : `Proceed to Pay Online ₹${finalTotal}`
                  }
                </button>
              </form>
            </div>
          )}

          {/* Order Summary */}
          <div className="bg-white rounded-lg shadow-sm p-6 h-fit">
            <h2 className="text-xl font-semibold mb-6">Order Summary</h2>

            <div className="space-y-4 mb-6">
              {items.map((item) => (
                <div key={`${item.productId}-${item.size}`} className="flex justify-between items-center">
                  <div className="flex items-center space-x-3">
                    <img
                      src={item.image}
                      alt={item.name}
                      className="w-12 h-12 object-cover rounded"
                    />
                    <div>
                      <p className="font-medium text-sm">{item.name}</p>
                      <p className="text-gray-500 text-sm">Size: {item.size} {item.color && `| Color: ${item.color}`}</p>
                      <p className="text-gray-500 text-sm">Qty: {item.quantity}</p>
                    </div>
                  </div>
                  <p className="font-semibold">
                    ₹{((item.discountPrice || item.price) * item.quantity).toFixed(2)}
                  </p>
                </div>
              ))}
            </div>

            <div className="border-t pt-4 space-y-2">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>₹{cartTotal.toFixed(2)}</span>
              </div>
              {settings.shippingEnabled && (
                <div className="flex justify-between">
                  <span>Shipping</span>
                  <span>{shippingCost === 0 ? "FREE" : `₹${shippingCost}`}</span>
                </div>
              )}
              {settings.gstEnabled && (
                <div className="flex justify-between">
                  <span>Tax ({settings.gstPercentage}% GST)</span>
                  <span>₹{tax.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between text-lg font-bold border-t pt-2">
                <span>Total</span>
                <span>₹{finalTotal.toFixed(2)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
