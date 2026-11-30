import { useState, useEffect } from "react";
import { trackEcommerce } from "../lib/analytics";

interface OrderItem {
  productId: {
    _id: string;
    name: string;
    images: string[];
  };
  name: string;
  price: number;
  quantity: number;
  size: string;
}

interface Order {
  _id: string;
  orderNumber: string;
  items: OrderItem[];
  subtotal: number;
  tax: number;
  shipping: number;
  total: number;
  status: string;
  paymentStatus: string;
  paymentMethod?: string;
  createdAt: string;
  shippingAddress: {
    fullName: string;
    address: string;
    flatHouseNumber: string;
    areaStreetSector: string;
    landmark: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
    phone: string;
  };
}

export function OrderConfirmationPage({ 
  orderId, 
  onNavigate 
}: { 
  orderId: string;
  onNavigate: (path: string, params?: any) => void;
}) {
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pollingActive, setPollingActive] = useState(true);

  useEffect(() => {
    if (orderId) {
      fetchOrderDetails();
      const pollInterval = setInterval(fetchOrderDetails, 3000);
      
      return () => {
        clearInterval(pollInterval);
        setPollingActive(false);
      };
    }
  }, [orderId]);

  const fetchOrderDetails = async () => {
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(
        `${import.meta.env.VITE_API_BASE_URL}/orders/${orderId}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json"
          }
        }
      );

      if (response.ok) {
        const result = await response.json();
        setOrder(result.data);
        setLoading(false);
        
        const isCodOrder = result.data.paymentMethod === "cod";
        if (result.data.paymentStatus === "paid" || isCodOrder) {
          setPollingActive(false);

          // TRK-06: Fire Purchase event once per order using database verified values
          const sessionKey = `purchase_sent_${orderId}`;
          if (!sessionStorage.getItem(sessionKey)) {
            sessionStorage.setItem(sessionKey, 'true');
            const ord = result.data;
            const items = (ord.items || []).map((i: any) => ({
              id: `${i.productId?._id || i.productId}_${i.size || 'free'}`,
              groupId: String(i.productId?._id || i.productId),
              name: i.name,
              price: i.price,
              quantity: i.quantity || 1,
              variant: i.size,
            }));

            trackEcommerce('purchase', items, {
              value: ord.total,
              transactionId: ord.orderNumber || ord._id,
              eventId: ord.eventId || `ord_${ord._id}`,
            });
          }
        }
      } else if (response.status === 404) {
        setError("Order not found");
        setLoading(false);
      }
    } catch (err) {
      console.error("Error fetching order details:", err);
      if (!order) {
        setError("Failed to fetch order details");
        setLoading(false);
      }
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "paid":
        return "✓";
      case "failed":
        return "✗";
      case "pending":
        return "⏳";
      default:
        return "•";
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "paid":
        return "text-green-600";
      case "failed":
        return "text-red-600";
      case "pending":
        return "text-yellow-600";
      default:
        return "text-gray-600";
    }
  };

  if (loading && !order) {
    return (
      <div className="min-h-screen bg-gray-50 py-8">
        <div className="max-w-2xl mx-auto px-4 text-center">
          <div className="bg-white rounded-lg shadow-sm p-8">
            <div className="animate-spin inline-block w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full"></div>
            <p className="mt-4 text-gray-600">Processing your order...</p>
            {pollingActive && (
              <p className="text-sm text-gray-500 mt-2">
                Waiting for payment confirmation...
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 py-8">
        <div className="max-w-2xl mx-auto px-4">
          <div className="bg-white rounded-lg shadow-sm p-8">
            <div className="text-center">
              <div className="text-4xl mb-4">❌</div>
              <h1 className="text-2xl font-bold text-red-600 mb-2">
                {error}
              </h1>
              <button
                onClick={() => onNavigate("orders")}
                className="mt-6 bg-blue-600 text-white px-6 py-2 rounded-lg hover:bg-blue-700"
              >
                View My Orders
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="min-h-screen bg-gray-50 py-8">
        <div className="max-w-2xl mx-auto px-4">
          <div className="bg-white rounded-lg shadow-sm p-8 text-center">
            <p className="text-gray-600">Order details not available</p>
          </div>
        </div>
      </div>
    );
  }

  const isPaid = order.paymentStatus === "paid";
  const isFailed = order.paymentStatus === "failed";
  const isCod = order.paymentMethod === "cod";

  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="max-w-2xl mx-auto px-4">
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 md:p-8 mb-6">
          <div className="text-center mb-8">
            {isCod ? (
              <>
                <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center text-3xl font-bold mx-auto mb-4">
                  ✓
                </div>
                <h1 className="text-2xl md:text-3xl font-black text-gray-900 mb-2">
                  Cash on Delivery Order Confirmed!
                </h1>
                <p className="text-gray-600 mb-2 font-medium">
                  Your order is booked. Pay ₹{order.total.toFixed(2)} when it arrives at your doorstep.
                </p>
                <div className="inline-flex items-center gap-2 bg-emerald-50 text-emerald-800 text-xs md:text-sm font-semibold px-3 py-1 rounded-full border border-emerald-200 mt-1">
                  <span>💵 Payment Method: Cash on Delivery (Payment Gateway Disabled)</span>
                </div>
                <p className="text-xs text-gray-500 mt-2 font-mono">
                  Order #{order.orderNumber}
                </p>
              </>
            ) : isPaid ? (
              <>
                <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center text-3xl font-bold mx-auto mb-4">
                  ✓
                </div>
                <h1 className="text-2xl md:text-3xl font-black text-emerald-600 mb-2">
                  Payment Successful & Order Confirmed!
                </h1>
                <p className="text-gray-600 mb-2">
                  Thank you for your purchase
                </p>
                <p className="text-xs text-gray-500 font-mono">
                  Order #{order.orderNumber}
                </p>
              </>
            ) : isFailed ? (
              <>
                <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center text-3xl font-bold mx-auto mb-4">
                  ✗
                </div>
                <h1 className="text-2xl md:text-3xl font-black text-red-600 mb-2">
                  Payment Failed
                </h1>
                <p className="text-gray-600">Please try again</p>
              </>
            ) : (
              <>
                <div className="text-4xl mb-4 animate-pulse">⏳</div>
                <h1 className="text-2xl md:text-3xl font-black text-yellow-600 mb-2">
                  Payment Processing
                </h1>
                <p className="text-gray-600">
                  We're confirming your online payment...
                </p>
              </>
            )}
          </div>

          {/* COD Notice Box */}
          {isCod && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-6 text-sm text-amber-900 flex items-start gap-3">
              <span className="text-xl">📦</span>
              <div>
                <p className="font-bold">What's Next for Your COD Order?</p>
                <p className="text-xs text-amber-800 mt-0.5">
                  Our warehouse will pack and dispatch your parcel. Please keep <strong>₹{order.total.toFixed(2)}</strong> ready in cash or UPI QR code for the delivery courier.
                </p>
              </div>
            </div>
          )}

          <div className="border-t pt-6">
            <div className="grid grid-cols-2 gap-4 mb-6">
              <div>
                <p className="text-xs text-gray-500 uppercase tracking-wider mb-1 font-semibold">Order Status</p>
                <p className="font-bold capitalize text-gray-900">{order.status}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 uppercase tracking-wider mb-1 font-semibold">Payment Status</p>
                <p className={`font-bold capitalize ${isCod ? 'text-amber-600' : getStatusColor(order.paymentStatus)}`}>
                  {isCod ? 'Pay on Delivery (Pending)' : `${getStatusIcon(order.paymentStatus)} ${order.paymentStatus}`}
                </p>
              </div>
              <div>
                <p className="text-xs text-gray-500 uppercase tracking-wider mb-1 font-semibold">Order Date</p>
                <p className="font-semibold text-gray-900">
                  {new Date(order.createdAt).toLocaleDateString("en-IN", {
                    year: "numeric",
                    month: "short",
                    day: "numeric"
                  })}
                </p>
              </div>
              <div>
                <p className="text-xs text-gray-500 uppercase tracking-wider mb-1 font-semibold">Payment Method</p>
                <p className="font-semibold text-gray-900">
                  {isCod ? 'Cash on Delivery (COD)' : 'Prepaid (Razorpay Gateway)'}
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 md:p-8 mb-6">
          <h2 className="text-lg font-bold mb-4 text-gray-900">Order Items</h2>
          <div className="space-y-4">
            {order.items.map((item, index) => (
              <div key={index} className="flex gap-4 pb-4 border-b border-gray-100 last:border-b-0 items-center">
                <img
                  src={item.productId.images?.[0] || "/placeholder.png"}
                  alt={item.name}
                  className="w-16 h-16 object-cover rounded-lg border border-gray-200"
                />
                <div className="flex-1 min-w-0">
                  <h3 className="font-bold text-gray-900 text-sm truncate">{item.name}</h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Size: <span className="font-semibold text-gray-700">{item.size}</span> • Qty: <span className="font-semibold text-gray-700">{item.quantity}</span>
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-bold text-gray-900 text-sm">₹{(item.price * item.quantity).toFixed(2)}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="border-t border-gray-100 mt-4 pt-4 space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-gray-600">Subtotal</span>
              <span className="font-medium text-gray-900">₹{order.subtotal.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Shipping</span>
              <span className="font-medium text-gray-900">
                {order.shipping === 0 ? <span className="text-emerald-600 font-bold">FREE</span> : `₹${order.shipping.toFixed(2)}`}
              </span>
            </div>
            {order.tax > 0 && (
              <div className="flex justify-between">
                <span className="text-gray-600">Tax (GST)</span>
                <span className="font-medium text-gray-900">₹{order.tax.toFixed(2)}</span>
              </div>
            )}
            <div className="flex justify-between text-base md:text-lg font-black border-t border-gray-200 pt-3 text-gray-900">
              <span>{isCod ? 'Total Payable on Delivery' : 'Total Amount'}</span>
              <span className="text-red-600">₹{order.total.toFixed(2)}</span>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 md:p-8 mb-6">
          <h2 className="text-lg font-bold mb-3 text-gray-900">Delivery Address</h2>
          <div className="text-sm text-gray-700 space-y-1">
            <p className="font-bold text-gray-900">{order.shippingAddress.fullName}</p>
            <p>{order.shippingAddress.flatHouseNumber} {order.shippingAddress.areaStreetSector}</p>
            {order.shippingAddress.landmark && (
              <p className="text-gray-500">Landmark: {order.shippingAddress.landmark}</p>
            )}
            <p>
              {order.shippingAddress.city}, {order.shippingAddress.state} - {order.shippingAddress.postalCode}
            </p>
            <p>{order.shippingAddress.country}</p>
            <p className="pt-2 font-medium text-gray-900">📞 Phone: {order.shippingAddress.phone}</p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 mb-8">
          {isPaid || isCod ? (
            <>
              <button
                onClick={() => onNavigate("orders")}
                className="flex-1 bg-red-600 text-white font-bold py-3 px-4 rounded-xl hover:bg-red-700 transition-colors shadow-sm text-center text-sm"
              >
                View My Orders
              </button>
              <button
                onClick={() => onNavigate("shop")}
                className="flex-1 bg-gray-100 text-gray-800 font-bold py-3 px-4 rounded-xl hover:bg-gray-200 transition-colors text-center text-sm"
              >
                Continue Shopping
              </button>
            </>
          ) : isFailed ? (
            <>
              <button
                onClick={() => onNavigate("checkout")}
                className="flex-1 bg-red-600 text-white font-bold py-3 px-4 rounded-xl hover:bg-red-700 transition-colors shadow-sm text-center text-sm"
              >
                Try Again
              </button>
              <button
                onClick={() => onNavigate("cart")}
                className="flex-1 bg-gray-100 text-gray-800 font-bold py-3 px-4 rounded-xl hover:bg-gray-200 transition-colors text-center text-sm"
              >
                Back to Cart
              </button>
            </>
          ) : (
            <div className="w-full bg-yellow-50 border border-yellow-200 text-yellow-800 px-4 py-3 rounded-xl text-center">
              <p className="font-semibold">Please keep this page open while we confirm your payment...</p>
              <p className="text-xs mt-1 text-yellow-700">
                You can also check your order status in "My Orders"
              </p>
            </div>
          )}
        </div>

        {!isPaid && !isCod && (
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 text-center text-xs text-blue-800">
            <p>📧 A confirmation email will be sent once your payment is verified</p>
          </div>
        )}
      </div>
    </div>
  );
}
