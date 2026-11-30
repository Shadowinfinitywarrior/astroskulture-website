import { useState, useEffect } from 'react';
import AdminLayout from '../../components/admin/AdminLayout';
import { Eye, Trash2 } from 'lucide-react';

interface Order {
  _id: string;
  orderNumber?: string;
  userId?: {
    email: string;
    fullName: string;
    phone?: string;
  };
  items: Array<{
    productId: string;
    name: string;
    price: number;
    quantity: number;
    size?: string;
    color?: string;
  }>;
  subtotal?: number;
  tax?: number;
  shipping?: number;
  total?: number;
  totalAmount?: number;
  status: string;
  paymentStatus?: string;
  paymentMethod?: 'razorpay' | 'cod' | string;
  shippingAddress: {
    fullName: string;
    address: string;
    city: string;
    postalCode: string;
    country: string;
    phone?: string;
  };
  createdAt: string;
}

interface AdminOrdersPageProps {
  onNavigate: (page: string) => void;
}

export default function AdminOrdersPage({ onNavigate }: AdminOrdersPageProps) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'cod' | 'razorpay'>('all');
  const [isEditingPrices, setIsEditingPrices] = useState(false);
  const [editingPrices, setEditingPrices] = useState({
    subtotal: 0,
    tax: 0,
    shipping: 0,
    total: 0
  });

  // FIXED: Use environment-based API URL
  const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ||
    (import.meta.env.PROD
      ? 'https://astroskulture.in/api'
      : 'http://localhost:5000/api'
    );

  useEffect(() => {
    fetchOrders();
  }, []);

  const fetchOrders = async () => {
    const token = localStorage.getItem('adminToken');
    try {
      setLoading(true);
      console.log('📦 Fetching orders from:', `${API_BASE_URL}/admin/orders`);

      const response = await fetch(`${API_BASE_URL}/admin/orders`, {
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });

      console.log('📦 Orders response status:', response.status);

      const result = await response.json();

      if (result.success) {
        console.log('📦 Orders data received:', result.data?.length || 0, 'orders');
        // Show all orders except strictly cancelled ones, or just show all
        const ordersToShow = (result.data || []).filter((order: Order) => order.status !== 'cancelled');
        console.log('✅ Showing', ordersToShow.length, 'orders');
        setOrders(ordersToShow);
      } else {
        console.error('Error fetching orders:', result.message);
        setOrders([]);
      }
    } catch (error) {
      console.error('Error fetching orders:', error);
      setOrders([]);
    } finally {
      setLoading(false);
    }
  };

  const syncPayments = async () => {
    const token = localStorage.getItem('adminToken');
    try {
      setLoading(true);
      console.log('🔄 Triggering payment synchronization...');

      const response = await fetch(`${API_BASE_URL}/admin/sync-payments`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
      });

      const result = await response.json();

      if (result.success) {
        console.log('✅ Sync result:', result);
        alert(`Sync complete! ${result.data.updatedCount} orders were updated to 'paid'.`);
        fetchOrders();
      } else {
        console.error('❌ Sync failed:', result.message);
        alert(result.message || 'Sync failed');
      }
    } catch (error) {
      console.error('❌ Error syncing payments:', error);
      alert('Error syncing payments. Please check console.');
    } finally {
      setLoading(false);
    }
  };

  const updateOrderStatus = async (orderId: string, status: string) => {
    const token = localStorage.getItem('adminToken');
    try {
      console.log('🔄 Updating order status:', { orderId, status });

      const response = await fetch(`${API_BASE_URL}/admin/orders/${orderId}/status`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ status }),
      });

      const result = await response.json();

      if (result.success) {
        console.log('✅ Order status updated successfully');
        fetchOrders();
        if (selectedOrder?._id === orderId) {
          setSelectedOrder({ ...selectedOrder, status });
        }
      } else {
        console.error('Error updating order status:', result.message);
        alert(result.message || 'Failed to update order status');
      }
    } catch (error) {
      console.error('Error updating order status:', error);
      alert('Failed to update order status');
    }
  };

  const updateOrderPaymentStatus = async (orderId: string, paymentStatus: string) => {
    const token = localStorage.getItem('adminToken');
    try {
      console.log('💳 Updating payment status:', { orderId, paymentStatus });

      const response = await fetch(`${API_BASE_URL}/admin/orders/${orderId}/status`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ paymentStatus }),
      });

      const result = await response.json();

      if (result.success) {
        console.log('✅ Payment status updated successfully');
        fetchOrders();
        if (selectedOrder?._id === orderId) {
          setSelectedOrder({ ...selectedOrder, paymentStatus });
        }
      } else {
        console.error('Error updating payment status:', result.message);
        alert(result.message || 'Failed to update payment status');
      }
    } catch (error) {
      console.error('Error updating payment status:', error);
      alert('Failed to update payment status');
    }
  };

  const startEditingPrices = () => {
    if (selectedOrder) {
      setEditingPrices({
        subtotal: selectedOrder.subtotal || 0,
        tax: selectedOrder.tax || 0,
        shipping: selectedOrder.shipping || 0,
        total: selectedOrder.total || selectedOrder.totalAmount || 0
      });
      setIsEditingPrices(true);
    }
  };

  const cancelEditingPrices = () => {
    setIsEditingPrices(false);
    setEditingPrices({ subtotal: 0, tax: 0, shipping: 0, total: 0 });
  };

  const updateOrderPrices = async () => {
    if (!selectedOrder) return;

    const token = localStorage.getItem('adminToken');
    try {
      console.log('💰 Updating order prices:', editingPrices);

      const response = await fetch(`${API_BASE_URL}/admin/orders/${selectedOrder._id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          subtotal: Number(editingPrices.subtotal),
          tax: Number(editingPrices.tax),
          shipping: Number(editingPrices.shipping),
          total: Number(editingPrices.total)
        }),
      });

      const result = await response.json();

      if (result.success) {
        console.log('✅ Order prices updated successfully');
        setSelectedOrder(result.data);
        setIsEditingPrices(false);
        fetchOrders();
        alert('Order prices updated successfully');
      } else {
        console.error('Error updating order prices:', result.message);
        alert(result.message || 'Failed to update order prices');
      }
    } catch (error) {
      console.error('Error updating order prices:', error);
      alert('Failed to update order prices');
    }
  };

  const deleteOrder = async (orderId: string) => {
    if (!confirm('Are you sure you want to delete this order?')) return;

    const token = localStorage.getItem('adminToken');
    try {
      console.log('🗑️ Deleting order:', orderId);

      const response = await fetch(`${API_BASE_URL}/admin/orders/${orderId}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });

      const result = await response.json();

      if (result.success) {
        console.log('✅ Order deleted successfully');
        setOrders(orders.filter(order => order._id !== orderId));
        setSelectedOrder(null);
      } else {
        console.error('Error deleting order:', result.message);
        alert(result.message || 'Failed to delete order');
      }
    } catch (error) {
      console.error('Error deleting order:', error);
      alert('Failed to delete order');
    }
  };

  const getStatusColor = (status: string) => {
    const colors: Record<string, string> = {
      pending: 'bg-yellow-100 text-yellow-800',
      processing: 'bg-blue-100 text-blue-800',
      shipped: 'bg-purple-100 text-purple-800',
      delivered: 'bg-green-100 text-green-800',
      cancelled: 'bg-red-100 text-red-800',
    };
    return colors[status] || 'bg-slate-100 text-slate-800';
  };

  if (loading) {
    return (
      <AdminLayout currentPage="orders" onNavigate={onNavigate}>
        <div className="max-w-7xl mx-auto">
          <div className="flex justify-center items-center h-64">
            <div className="text-lg text-slate-600">Loading orders...</div>
          </div>
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout currentPage="orders" onNavigate={onNavigate}>
      <div className="max-w-7xl mx-auto">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
          <div>
            <h1 className="text-3xl font-bold text-slate-900">Orders</h1>
            <p className="text-xs text-slate-500 mt-1">Manage customer orders, track payments, and verify COD receipts</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center bg-white border border-slate-300 rounded-lg p-1 shadow-xs">
              <button
                onClick={() => setPaymentFilter('all')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                  paymentFilter === 'all'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Orders ({orders.length})
              </button>
              <button
                onClick={() => setPaymentFilter('cod')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                  paymentFilter === 'cod'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                💵 COD ({orders.filter(o => o.paymentMethod === 'cod').length})
              </button>
              <button
                onClick={() => setPaymentFilter('razorpay')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                  paymentFilter === 'razorpay'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                💳 Prepaid ({orders.filter(o => o.paymentMethod !== 'cod').length})
              </button>
            </div>
            <button
              onClick={syncPayments}
              className="bg-blue-600 text-white px-3.5 py-2 rounded-lg hover:bg-blue-700 transition-colors flex items-center gap-1.5 text-xs font-semibold shadow-xs"
              title="Check Razorpay for pending orders"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Sync Payments
            </button>
            <button
              onClick={fetchOrders}
              className="bg-slate-900 text-white px-3.5 py-2 rounded-lg hover:bg-slate-800 transition-colors text-xs font-semibold shadow-xs"
            >
              Refresh
            </button>
          </div>
        </div>

        <div className="bg-white rounded-lg shadow overflow-hidden">
          {orders.length === 0 ? (
            <div className="text-center py-8">
              <p className="text-slate-500">No orders found.</p>
              <button
                onClick={fetchOrders}
                className="mt-4 bg-slate-900 text-white px-4 py-2 rounded-lg hover:bg-slate-800 transition-colors"
              >
                Retry Loading Orders
              </button>
            </div>
          ) : (
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                    Order ID
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                    Customer
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                    Total
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                    Payment
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                    Order Status
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                    Date
                  </th>
                  <th className="px-6 py-3 text-right text-xs font-medium text-slate-500 uppercase tracking-wider">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-slate-200">
                {orders
                  .filter(order => {
                    if (paymentFilter === 'cod') return order.paymentMethod === 'cod';
                    if (paymentFilter === 'razorpay') return order.paymentMethod !== 'cod';
                    return true;
                  })
                  .map((order) => (
                  <tr key={order._id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-semibold text-slate-900">
                      {order.orderNumber || order._id.slice(-8)}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-900">
                      <div className="font-medium">
                        {order.userId
                          ? order.userId.fullName
                          : order.shippingAddress?.fullName || 'Guest'}
                      </div>
                      <div className="text-xs text-slate-500">
                        {order.userId?.email || order.shippingAddress?.phone || ''}
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-bold text-slate-900">
                      ₹{(order.total || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      {order.paymentMethod === 'cod' ? (
                        <div>
                          <span className="px-2.5 py-0.5 inline-flex text-xs leading-5 font-bold rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                            💵 Cash on Delivery
                          </span>
                          <span className={`block text-[11px] font-semibold mt-0.5 ${
                            order.paymentStatus === 'paid' ? 'text-green-700' : 'text-amber-700'
                          }`}>
                            {order.paymentStatus === 'paid' ? '✓ Payment Collected' : '⏳ Pay on Delivery'}
                          </span>
                        </div>
                      ) : (
                        <div>
                          <span className="px-2.5 py-0.5 inline-flex text-xs leading-5 font-bold rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300">
                            💳 Online (Razorpay)
                          </span>
                          <span className={`block text-[11px] font-semibold mt-0.5 ${
                            order.paymentStatus === 'paid' ? 'text-green-700' : 'text-slate-500'
                          }`}>
                            {order.paymentStatus === 'paid' ? '✓ Paid Online' : (order.paymentStatus || 'Pending')}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className={`px-2.5 py-1 inline-flex text-xs leading-5 font-bold rounded-full capitalize ${getStatusColor(order.status)}`}>
                        {order.status}
                      </span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-xs text-slate-600">
                      {new Date(order.createdAt).toLocaleDateString('en-IN', {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric'
                      })}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                      <button
                        onClick={() => setSelectedOrder(order)}
                        className="text-slate-600 hover:text-slate-900 mr-3 p-1 rounded hover:bg-slate-100 transition-colors"
                        title="View order details"
                      >
                        <Eye className="w-5 h-5" />
                      </button>
                      <button
                        onClick={() => deleteOrder(order._id)}
                        className="text-red-600 hover:text-red-900 p-1 rounded hover:bg-red-50 transition-colors"
                        title="Delete order"
                      >
                        <Trash2 className="w-5 h-5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {selectedOrder && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-2xl font-bold text-slate-900">Order Details</h2>
              <button
                onClick={() => setSelectedOrder(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded hover:bg-slate-100 transition-colors"
              >
                ×
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <h3 className="font-semibold text-slate-900 mb-2">Order Information</h3>
                <div className="bg-slate-50 p-4 rounded-lg space-y-2">
                  <p><span className="font-medium">Order ID:</span> {selectedOrder.orderNumber || selectedOrder._id}</p>
                  <p><span className="font-medium">Date:</span> {new Date(selectedOrder.createdAt).toLocaleString()}</p>
                  <p>
                    <span className="font-medium">Payment Method:</span>{' '}
                    <span className={`font-semibold ${selectedOrder.paymentMethod === 'cod' ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {selectedOrder.paymentMethod === 'cod' ? '💵 Cash on Delivery (COD)' : '💳 Online Payment (Razorpay)'}
                    </span>
                  </p>
                  <div className="flex items-center gap-2 pt-0.5">
                    <span className="font-medium">Payment Status:</span>{' '}
                    <span className={`font-bold capitalize px-2 py-0.5 rounded text-xs ${
                      selectedOrder.paymentStatus === 'paid'
                        ? 'bg-green-100 text-green-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}>
                      {selectedOrder.paymentStatus === 'paid' ? 'Paid' : 'Pending'}
                    </span>
                    {selectedOrder.paymentStatus !== 'paid' && (
                      <button
                        onClick={() => updateOrderPaymentStatus(selectedOrder._id, 'paid')}
                        className="ml-2 px-2.5 py-1 bg-green-600 hover:bg-green-700 text-white rounded text-xs font-bold shadow-xs transition-colors"
                        title="Mark payment as collected / received"
                      >
                        ✓ Mark as Paid
                      </button>
                    )}
                  </div>

                  {!isEditingPrices && (
                    <>
                      <p><span className="font-medium">Subtotal:</span> ₹{(selectedOrder.subtotal || 0).toLocaleString()}</p>
                      <p><span className="font-medium">Tax (18% GST):</span> ₹{(selectedOrder.tax || 0).toLocaleString()}</p>
                      <p><span className="font-medium">Shipping:</span> ₹{(selectedOrder.shipping || 0).toLocaleString()}</p>
                      <p className="text-lg"><span className="font-semibold">Total:</span> ₹{(selectedOrder.total || selectedOrder.totalAmount || 0).toLocaleString()}</p>
                      <button
                        onClick={startEditingPrices}
                        className="mt-2 px-3 py-1 bg-blue-600 text-white rounded text-sm hover:bg-blue-700 transition-colors"
                      >
                        Edit Prices
                      </button>
                    </>
                  )}

                  {isEditingPrices && (
                    <div className="space-y-3 mt-4 pt-4 border-t">
                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Subtotal (₹)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={editingPrices.subtotal}
                          onChange={(e) => setEditingPrices({ ...editingPrices, subtotal: Number(e.target.value) || 0 })}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Tax - 18% GST (₹)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={editingPrices.tax}
                          onChange={(e) => setEditingPrices({ ...editingPrices, tax: Number(e.target.value) || 0 })}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Shipping (₹)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={editingPrices.shipping}
                          onChange={(e) => setEditingPrices({ ...editingPrices, shipping: Number(e.target.value) || 0 })}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Total (₹)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={editingPrices.total}
                          onChange={(e) => setEditingPrices({ ...editingPrices, total: Number(e.target.value) || 0 })}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        />
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={updateOrderPrices}
                          className="flex-1 px-3 py-2 bg-green-600 text-white rounded hover:bg-green-700 transition-colors"
                        >
                          Save
                        </button>
                        <button
                          onClick={cancelEditingPrices}
                          className="flex-1 px-3 py-2 bg-slate-600 text-white rounded hover:bg-slate-700 transition-colors"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div>
                <h3 className="font-semibold text-slate-900 mb-2">Status</h3>
                <select
                  value={selectedOrder.status}
                  onChange={(e) => updateOrderStatus(selectedOrder._id, e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-slate-900 focus:border-transparent"
                >
                  <option value="pending">Pending</option>
                  <option value="processing">Processing</option>
                  <option value="shipped">Shipped</option>
                  <option value="delivered">Delivered</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>

              <div>
                <h3 className="font-semibold text-slate-900 mb-2">Shipping Address</h3>
                <div className="bg-slate-50 p-4 rounded-lg">
                  <p>{selectedOrder.shippingAddress.fullName}</p>
                  <p>{selectedOrder.shippingAddress.address}</p>
                  <p>{selectedOrder.shippingAddress.city}, {selectedOrder.shippingAddress.postalCode}</p>
                  <p>{selectedOrder.shippingAddress.country}</p>
                  {(selectedOrder.shippingAddress.phone || selectedOrder.userId?.phone) && (
                    <p>{selectedOrder.shippingAddress.phone || selectedOrder.userId?.phone}</p>
                  )}
                </div>
              </div>

              <div>
                <h3 className="font-semibold text-slate-900 mb-2">Items</h3>
                <div className="space-y-2">
                  {selectedOrder.items.map((item, index) => (
                    <div key={index} className="flex justify-between items-center bg-slate-50 p-3 rounded-lg">
                      <div>
                        <p className="font-medium">{item.name}</p>
                        <p className="text-sm text-slate-600">
                          {item.quantity} x {item.size && `Size: ${item.size}`} {item.color && `| Color: ${item.color}`}
                        </p>
                      </div>
                      <p className="font-medium">₹{(item.price * item.quantity).toFixed(2)}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}