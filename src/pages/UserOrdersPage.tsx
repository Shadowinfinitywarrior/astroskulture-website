import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { apiService } from '../lib/mongodb';
import { LogOut } from 'lucide-react';

interface OrderItem {
  productId: {
    _id: string;
    name: string;
    images: string[];
    slug: string;
  };
  quantity: number;
  size: string;
  price: number;
}

interface Order {
  _id: string;
  orderNumber: string;
  total: number;
  status: 'pending' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled';
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded';
  paymentMethod?: 'razorpay' | 'cod' | string;
  createdAt: string;
  items: OrderItem[];
  shippingAddress: {
    fullName: string;
    flatHouseNumber?: string;
    areaStreetSector?: string;
    landmark?: string;
    address: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
    phone?: string;
  };
}

const UserOrdersPage = ({ onNavigate }: { onNavigate: (page: string) => void }) => {
  const { user, signOut } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const handleSignOut = async () => {
    try {
      await signOut();
      onNavigate('home');
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  useEffect(() => {
    if (user) {
      fetchUserOrders();
    } else {
      setLoading(false);
      setError('Please sign in to view your orders');
    }
  }, [user]);

  const fetchUserOrders = async () => {
    try {
      const result = await apiService.getOrders();
      if (result.success) {
        setOrders(result.data || []);
      } else {
        setError('Failed to fetch orders');
      }
    } catch (error) {
      console.error('Error fetching orders:', error);
      setError('Error fetching orders');
    } finally {
      setLoading(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    if (!confirm('Are you sure you want to cancel this order? This will restore the stock of the items.')) {
      return;
    }
    
    try {
      setLoading(true);
      setError('');
      const result = await apiService.updateOrderStatus(orderId, 'cancelled');
      if (result.success) {
        alert('Order cancelled successfully!');
        await fetchUserOrders();
      } else {
        alert(result.message || 'Failed to cancel order');
        setLoading(false);
      }
    } catch (err: any) {
      console.error('Error cancelling order:', err);
      alert(err.message || 'Error occurred while cancelling order');
      setLoading(false);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'delivered': return 'bg-green-100 text-green-800';
      case 'shipped': return 'bg-blue-100 text-blue-800';
      case 'confirmed': return 'bg-purple-100 text-purple-800';
      case 'cancelled': return 'bg-red-100 text-red-800';
      default: return 'bg-yellow-100 text-yellow-800';
    }
  };

  const getPaymentStatusColor = (status: string) => {
    switch (status) {
      case 'paid': return 'bg-green-100 text-green-800';
      case 'refunded': return 'bg-blue-100 text-blue-800';
      case 'failed': return 'bg-red-100 text-red-800';
      default: return 'bg-yellow-100 text-yellow-800';
    }
  };

  if (loading) return <div className="container mx-auto px-4 py-8">Loading your orders...</div>;
  if (error) return <div className="container mx-auto px-4 py-8 text-red-500">{error}</div>;

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="flex items-center justify-between mb-8">
        <h1 className="text-3xl font-bold text-gray-900">My Orders</h1>
        {user && (
          <button
            onClick={handleSignOut}
            className="flex items-center gap-1.5 px-4 py-2 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 rounded-xl text-sm font-bold transition-all shadow-xs active:scale-95"
            title="Sign out of your account"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        )}
      </div>
      
      {orders.length === 0 ? (
        <div className="bg-white rounded-lg shadow-md p-8 text-center">
          <div className="text-6xl mb-4">📦</div>
          <h2 className="text-2xl font-semibold mb-4">No orders yet</h2>
          <p className="text-gray-600 mb-6">You haven't placed any orders yet. Start shopping to see your orders here!</p>
          <button 
            onClick={() => onNavigate('shop')}
            className="bg-blue-500 text-white px-6 py-3 rounded-lg hover:bg-blue-600 transition-colors"
          >
            Start Shopping
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {orders.map((order) => (
            <div key={order._id} className="bg-white rounded-lg shadow-md overflow-hidden">
              {/* Order Header */}
              <div className="bg-gray-50 px-6 py-4 border-b">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between">
                  <div>
                    <h3 className="text-lg font-semibold">Order #{order.orderNumber}</h3>
                    <p className="text-gray-600 text-sm">
                      Placed on {new Date(order.createdAt).toLocaleDateString('en-US', {
                        year: 'numeric',
                        month: 'long',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 mt-2 md:mt-0 items-center">
                    <span className={`px-3 py-1 rounded-full text-xs font-bold ${getStatusColor(order.status)}`}>
                      {order.status.charAt(0).toUpperCase() + order.status.slice(1)}
                    </span>
                    <span className={`px-3 py-1 rounded-full text-xs font-bold ${
                      order.paymentMethod === 'cod' 
                        ? 'bg-amber-100 text-amber-800 border border-amber-300' 
                        : getPaymentStatusColor(order.paymentStatus)
                    }`}>
                      {order.paymentMethod === 'cod' ? '💵 Cash on Delivery (Pay on Arrival)' : `💳 Prepaid: ${order.paymentStatus}`}
                    </span>
                  </div>
                </div>
              </div>

              {/* Order Items */}
              <div className="p-6">
                <div className="space-y-4">
                  {order.items.map((item, index) => (
                    <div key={index} className="flex items-center gap-4 pb-4 border-b last:border-b-0 last:pb-0">
                      <div className="w-16 h-16 bg-gray-200 rounded flex items-center justify-center">
                        {item.productId && item.productId.images && item.productId.images.length > 0 ? (
                          <img 
                            src={typeof item.productId.images[0] === 'object' ? (item.productId.images[0] as any).url : item.productId.images[0]} 
                            alt={item.productId.name}
                            className="w-full h-full object-cover rounded"
                          />
                        ) : (
                          <span className="text-gray-400 text-xs">No image</span>
                        )}
                      </div>
                      <div className="flex-1">
                        <h4 className="font-semibold">{item.productId?.name || 'Product unavailable'}</h4>
                        <p className="text-gray-600 text-sm">
                          Size: {item.size} • Qty: {item.quantity}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-semibold">₹{(item.price * item.quantity).toFixed(2)}</p>
                        <p className="text-gray-600 text-sm">₹{item.price.toFixed(2)} each</p>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Order Summary */}
                <div className="mt-6 pt-6 border-t">
                  <div className="flex justify-between items-start md:items-center flex-col md:flex-row gap-4">
                    <div>
                      <p className="text-sm text-gray-600 text-left">
                        <span className="font-semibold">Shipped to:</span>{' '}
                        {order.shippingAddress.fullName || user?.fullName} -{' '}
                        {order.shippingAddress.flatHouseNumber ? `${order.shippingAddress.flatHouseNumber}, ` : ''}
                        {order.shippingAddress.areaStreetSector ? `${order.shippingAddress.areaStreetSector}, ` : ''}
                        {order.shippingAddress.landmark ? `(Near: ${order.shippingAddress.landmark}), ` : ''}
                        {order.shippingAddress.address}, {order.shippingAddress.city}, {order.shippingAddress.state} {order.shippingAddress.postalCode}
                      </p>
                    </div>
                    <div className="text-right w-full md:w-auto">
                      <p className="text-lg font-semibold">Total: ₹{order.total.toFixed(2)}</p>
                      <div className="flex gap-2 mt-3 justify-end">
                        {order.status === 'delivered' && (
                          <button className="bg-green-500 text-white px-4 py-2 rounded text-sm hover:bg-green-600">
                            Reorder
                          </button>
                        )}
                        {order.status === 'pending' && (
                          <button 
                            onClick={() => handleCancelOrder(order._id)}
                            className="bg-red-500 text-white px-4 py-2 rounded text-sm hover:bg-red-600"
                          >
                            Cancel Order
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default UserOrdersPage;