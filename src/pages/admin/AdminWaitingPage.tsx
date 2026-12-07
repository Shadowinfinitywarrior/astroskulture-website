import { useState, useEffect } from 'react';
import AdminLayout from '../../components/admin/AdminLayout';
import { Clock, Eye, Trash2, RefreshCw, Search, Phone, Mail, AlertTriangle, ShoppingBag, X } from 'lucide-react';
import { apiService } from '../../lib/mongodb';

interface WaitingItem {
  productId?: {
    _id: string;
    name: string;
    images?: Array<{ url: string } | string>;
    slug?: string;
  } | string;
  name: string;
  price: number;
  quantity: number;
  size?: string;
  color?: string;
  image?: string;
}

interface WaitingCheckout {
  _id: string;
  userId?: {
    _id: string;
    fullName?: string;
    email?: string;
    phone?: string;
  };
  customer?: {
    fullName?: string;
    email?: string;
    phone?: string;
  };
  items: WaitingItem[];
  subtotal: number;
  tax: number;
  shipping: number;
  total: number;
  shippingAddress?: {
    fullName?: string;
    flatHouseNumber?: string;
    areaStreetSector?: string;
    landmark?: string;
    address?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
    phone?: string;
  };
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  status: 'in_cart' | 'checkout_started' | 'payment_initiated' | 'payment_failed' | 'cancelled' | 'cod_waiting' | string;
  failureReason?: string;
  attemptCount?: number;
  lastActivityAt?: string;
  createdAt: string;
  updatedAt: string;
}

interface AdminWaitingPageProps {
  onNavigate: (page: string) => void;
}

export default function AdminWaitingPage({ onNavigate }: AdminWaitingPageProps) {
  const [waitingList, setWaitingList] = useState<WaitingCheckout[]>([]);
  const [selectedEntry, setSelectedEntry] = useState<WaitingCheckout | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    fetchWaitingList();
  }, []);

  const fetchWaitingList = async () => {
    try {
      setLoading(true);
      const result = await apiService.adminGetWaitingCheckouts();
      if (result.success) {
        setWaitingList(result.data || []);
      } else {
        setWaitingList([]);
      }
    } catch (error) {
      console.error('Error fetching waiting list:', error);
      setWaitingList([]);
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Remove this user from the Waiting list?')) return;
    try {
      const result = await apiService.adminDeleteWaitingCheckout(id);
      if (result.success) {
        setWaitingList(prev => prev.filter(item => item._id !== id));
        if (selectedEntry?._id === id) setSelectedEntry(null);
      } else {
        alert(result.message || 'Failed to delete entry');
      }
    } catch (error) {
      console.error('Error deleting waiting entry:', error);
      alert('Failed to delete waiting entry');
    }
  };

  const handleClearAll = async () => {
    if (waitingList.length === 0) return;
    if (!confirm(`Clear all ${waitingList.length} waiting checkout entries?`)) return;
    try {
      const result = await apiService.adminClearWaitingCheckouts();
      if (result.success) {
        setWaitingList([]);
        setSelectedEntry(null);
      } else {
        alert(result.message || 'Failed to clear waiting list');
      }
    } catch (error) {
      console.error('Error clearing waiting list:', error);
      alert('Failed to clear waiting list');
    }
  };

  const getCustomerName = (entry: WaitingCheckout) => {
    return (
      entry.customer?.fullName ||
      entry.shippingAddress?.fullName ||
      entry.userId?.fullName ||
      'Customer'
    );
  };

  const getCustomerEmail = (entry: WaitingCheckout) => {
    return entry.customer?.email || entry.userId?.email || '';
  };

  const getCustomerPhone = (entry: WaitingCheckout) => {
    return entry.customer?.phone || entry.shippingAddress?.phone || entry.userId?.phone || '';
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'in_cart':
        return (
          <span className="px-2.5 py-1 inline-flex items-center gap-1 text-xs font-bold rounded-full bg-purple-100 text-purple-800 border border-purple-200">
            In Cart
          </span>
        );
      case 'cod_waiting':
        return (
          <span className="px-2.5 py-1 inline-flex items-center gap-1 text-xs font-bold rounded-full bg-rose-100 text-rose-800 border border-rose-200">
            COD (Unpaid)
          </span>
        );
      case 'payment_failed':
        return (
          <span className="px-2.5 py-1 inline-flex items-center gap-1 text-xs font-bold rounded-full bg-red-100 text-red-800 border border-red-200">
            Payment Failed
          </span>
        );
      case 'cancelled':
        return (
          <span className="px-2.5 py-1 inline-flex items-center gap-1 text-xs font-bold rounded-full bg-orange-100 text-orange-800 border border-orange-200">
            Cancelled
          </span>
        );
      case 'payment_initiated':
        return (
          <span className="px-2.5 py-1 inline-flex items-center gap-1 text-xs font-bold rounded-full bg-blue-100 text-blue-800 border border-blue-200">
            Gateway Opened
          </span>
        );
      case 'checkout_started':
      default:
        return (
          <span className="px-2.5 py-1 inline-flex items-center gap-1 text-xs font-bold rounded-full bg-amber-100 text-amber-800 border border-amber-200">
            At Checkout
          </span>
        );
    }
  };

  const filteredList = waitingList.filter((entry) => {
    if (statusFilter !== 'all' && entry.status !== statusFilter) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const name = getCustomerName(entry).toLowerCase();
    const email = getCustomerEmail(entry).toLowerCase();
    const phone = getCustomerPhone(entry).toLowerCase();
    const rzp = (entry.razorpayOrderId || '').toLowerCase();
    return name.includes(q) || email.includes(q) || phone.includes(q) || rzp.includes(q);
  });

  if (loading) {
    return (
      <AdminLayout currentPage="waiting" onNavigate={onNavigate}>
        <div className="max-w-7xl mx-auto">
          <div className="flex justify-center items-center h-64">
            <div className="flex flex-col items-center space-y-3">
              <RefreshCw className="w-8 h-8 text-slate-400 animate-spin" />
              <div className="text-lg text-slate-600">Loading waiting checkouts...</div>
            </div>
          </div>
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout currentPage="waiting" onNavigate={onNavigate}>
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <Clock className="w-7 h-7 text-amber-600" />
              <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">Waiting</h1>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-900 border border-amber-200">
                {waitingList.length} unpaid
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Users still in cart, on COD, at checkout, or with failed/cancelled payments without completing online payment
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={fetchWaitingList}
              className="bg-slate-900 text-white px-4 py-2 rounded-lg hover:bg-slate-800 transition-colors flex items-center gap-2 text-xs font-semibold shadow-xs"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
            {waitingList.length > 0 && (
              <button
                onClick={handleClearAll}
                className="bg-red-50 text-red-700 border border-red-200 px-4 py-2 rounded-lg hover:bg-red-100 transition-colors flex items-center gap-2 text-xs font-semibold"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear All
              </button>
            )}
          </div>
        </div>

        {/* Info Banner */}
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-900 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-700 flex-shrink-0 mt-0.5" />
          <span>
            Orders are only placed after successful online payment. Customers still in their cart, who selected COD previously, or who abandoned/failed checkout are listed here and automatically move to <strong>Orders</strong> once payment succeeds.
          </span>
        </div>

        {/* Filters & Search */}
        <div className="flex flex-col lg:flex-row justify-between gap-3 items-stretch lg:items-center">
          <div className="flex flex-wrap items-center bg-white border border-slate-200 rounded-lg p-1 gap-1 shadow-xs">
            {[
              { id: 'all', label: `All (${waitingList.length})` },
              { id: 'in_cart', label: `In Cart (${waitingList.filter(w => w.status === 'in_cart').length})` },
              { id: 'cod_waiting', label: `COD (${waitingList.filter(w => w.status === 'cod_waiting').length})` },
              { id: 'checkout_started', label: `At Checkout (${waitingList.filter(w => w.status === 'checkout_started').length})` },
              { id: 'payment_initiated', label: `Gateway (${waitingList.filter(w => w.status === 'payment_initiated').length})` },
              { id: 'payment_failed', label: `Failed (${waitingList.filter(w => w.status === 'payment_failed').length})` },
              { id: 'cancelled', label: `Cancelled (${waitingList.filter(w => w.status === 'cancelled').length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                  statusFilter === tab.id
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, email, phone..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-slate-900 focus:border-transparent outline-none"
            />
          </div>
        </div>

        {/* Table */}
        <div className="bg-white rounded-xl shadow-xs border border-slate-200 overflow-hidden">
          {filteredList.length === 0 ? (
            <div className="text-center py-12 px-4">
              <Clock className="w-10 h-10 text-slate-300 mx-auto mb-3" />
              <p className="text-slate-600 font-medium">No waiting checkouts found</p>
              <p className="text-xs text-slate-400 mt-1">
                Users who proceed to checkout without completing payment will appear here.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-5 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">
                      Customer
                    </th>
                    <th className="px-5 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">
                      Items
                    </th>
                    <th className="px-5 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">
                      Amount
                    </th>
                    <th className="px-5 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">
                      Stage / Status
                    </th>
                    <th className="px-5 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">
                      Last Activity
                    </th>
                    <th className="px-5 py-3 text-right text-xs font-semibold text-slate-500 uppercase tracking-wider">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-slate-200">
                  {filteredList.map((entry) => {
                    const name = getCustomerName(entry);
                    const email = getCustomerEmail(entry);
                    const phone = getCustomerPhone(entry);
                    return (
                      <tr key={entry._id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-5 py-4 whitespace-nowrap">
                          <div className="text-sm font-bold text-slate-900">{name}</div>
                          {email && (
                            <div className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                              <Mail className="w-3 h-3 text-slate-400" />
                              <span>{email}</span>
                            </div>
                          )}
                          {phone && (
                            <div className="text-xs text-slate-600 font-medium flex items-center gap-1 mt-0.5">
                              <Phone className="w-3 h-3 text-slate-400" />
                              <a href={`tel:${phone}`} className="hover:underline text-blue-600">{phone}</a>
                            </div>
                          )}
                        </td>
                        <td className="px-5 py-4">
                          <div className="text-xs font-semibold text-slate-800 flex items-center gap-1">
                            <ShoppingBag className="w-3.5 h-3.5 text-slate-400" />
                            <span>{entry.items?.reduce((acc, i) => acc + (i.quantity || 1), 0) || 0} item(s)</span>
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 max-w-[220px] truncate">
                            {entry.items?.map(i => `${i.name}${i.size ? ` (${i.size})` : ''}`).join(', ')}
                          </div>
                        </td>
                        <td className="px-5 py-4 whitespace-nowrap text-sm font-bold text-slate-900">
                          ₹{(entry.total || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="px-5 py-4">
                          <div>{getStatusBadge(entry.status)}</div>
                          {entry.failureReason && (
                            <p className="text-[11px] text-red-600 mt-1 max-w-[200px] truncate" title={entry.failureReason}>
                              {entry.failureReason}
                            </p>
                          )}
                          {(entry.attemptCount || 1) > 1 && (
                            <span className="text-[11px] text-slate-500 block mt-0.5">
                              {entry.attemptCount} attempts
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-4 whitespace-nowrap text-xs text-slate-600">
                          {new Date(entry.lastActivityAt || entry.updatedAt || entry.createdAt).toLocaleString('en-IN', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </td>
                        <td className="px-5 py-4 whitespace-nowrap text-right text-sm font-medium">
                          <button
                            onClick={() => setSelectedEntry(entry)}
                            className="text-slate-600 hover:text-slate-900 mr-2 p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
                            title="View checkout details"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleDelete(entry._id)}
                            className="text-red-600 hover:text-red-900 p-1.5 rounded-lg hover:bg-red-50 transition-colors"
                            title="Remove from waiting list"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Details Modal */}
      {selectedEntry && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex justify-between items-center mb-4 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Waiting Checkout Details</h2>
                <p className="text-xs text-slate-500">Order was not placed (unpaid checkout attempt)</p>
              </div>
              <button
                onClick={() => setSelectedEntry(null)}
                className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 text-sm">
              <div className="bg-slate-50 p-4 rounded-xl space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">{getCustomerName(selectedEntry)}</span>
                  {getStatusBadge(selectedEntry.status)}
                </div>
                {getCustomerEmail(selectedEntry) && (
                  <p className="text-xs text-slate-600">Email: {getCustomerEmail(selectedEntry)}</p>
                )}
                {getCustomerPhone(selectedEntry) && (
                  <p className="text-xs text-slate-600">Phone: {getCustomerPhone(selectedEntry)}</p>
                )}
                {selectedEntry.razorpayOrderId && (
                  <p className="text-xs text-slate-500 font-mono">Razorpay Order ID: {selectedEntry.razorpayOrderId}</p>
                )}
                {selectedEntry.razorpayPaymentId && (
                  <p className="text-xs text-slate-500 font-mono">Razorpay Payment ID: {selectedEntry.razorpayPaymentId}</p>
                )}
                {selectedEntry.failureReason && (
                  <p className="text-xs text-red-600 font-medium pt-1">
                    Reason: {selectedEntry.failureReason}
                  </p>
                )}
              </div>

              {selectedEntry.shippingAddress && (selectedEntry.shippingAddress.address || selectedEntry.shippingAddress.city) && (
                <div>
                  <h3 className="font-semibold text-slate-900 mb-1.5 text-xs uppercase tracking-wider">Entered Shipping Address</h3>
                  <div className="bg-slate-50 p-3.5 rounded-xl text-xs text-slate-700 space-y-0.5">
                    <p className="font-semibold text-slate-900">{selectedEntry.shippingAddress.fullName}</p>
                    <p>
                      {[
                        selectedEntry.shippingAddress.flatHouseNumber,
                        selectedEntry.shippingAddress.areaStreetSector,
                        selectedEntry.shippingAddress.address
                      ].filter(Boolean).join(', ')}
                    </p>
                    {selectedEntry.shippingAddress.landmark && (
                      <p>Landmark: {selectedEntry.shippingAddress.landmark}</p>
                    )}
                    <p>
                      {selectedEntry.shippingAddress.city}, {selectedEntry.shippingAddress.state} {selectedEntry.shippingAddress.postalCode}
                    </p>
                    <p>{selectedEntry.shippingAddress.country}</p>
                  </div>
                </div>
              )}

              <div>
                <h3 className="font-semibold text-slate-900 mb-2 text-xs uppercase tracking-wider">Cart Items</h3>
                <div className="space-y-2">
                  {selectedEntry.items.map((item, idx) => (
                    <div key={idx} className="flex justify-between items-center bg-slate-50 p-3 rounded-xl">
                      <div>
                        <p className="font-semibold text-slate-900 text-sm">{item.name}</p>
                        <p className="text-xs text-slate-600">
                          Qty: {item.quantity} {item.size && `• Size: ${item.size}`} {item.color && `• Color: ${item.color}`}
                        </p>
                      </div>
                      <p className="font-bold text-slate-900">
                        ₹{((item.price || 0) * (item.quantity || 1)).toFixed(2)}
                      </p>
                    </div>
                  ))}
                </div>
                <div className="border-t border-slate-200 mt-3 pt-3 space-y-1 text-xs">
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal</span>
                    <span>₹{(selectedEntry.subtotal || 0).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Shipping</span>
                    <span>₹{(selectedEntry.shipping || 0).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Tax (GST)</span>
                    <span>₹{(selectedEntry.tax || 0).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold text-slate-900 pt-1 border-t border-slate-100">
                    <span>Attempted Total</span>
                    <span>₹{(selectedEntry.total || 0).toFixed(2)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
