import { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import type { CartItem } from '../lib/types';
import { useAuth } from './AuthContext';
import { apiService } from '../lib/mongodb';

interface CartContextType {
  items: CartItem[];
  addToCart: (item: Omit<CartItem, 'quantity'>) => void;
  removeFromCart: (productId: string, size: string, color?: string) => void;
  updateQuantity: (productId: string, size: string, quantity: number, color?: string) => void;
  clearCart: () => void;
  cartTotal: number;
  cartCount: number;
  getItemQuantity: (productId: string, size: string, color?: string) => number;
}

const CartContext = createContext < CartContextType | undefined > (undefined);

export function CartProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const prevItemCountRef = useRef<number>(0);

  const [items, setItems] = useState < CartItem[] > (() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('cart');
      const parsed = saved ? JSON.parse(saved) : [];
      prevItemCountRef.current = parsed.length;
      return parsed;
    }
    return [];
  });

  useEffect(() => {
    localStorage.setItem('cart', JSON.stringify(items));
  }, [items]);

  // Sync logged-in user's unpaid cart to Waiting list so admins see customers who didn't pay yet
  useEffect(() => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    if (!user?._id || !token) return;

    const timer = setTimeout(() => {
      if (items.length > 0) {
        prevItemCountRef.current = items.length;
        const isCheckoutRoute = typeof window !== 'undefined' && window.location.pathname === '/checkout';
        apiService.trackWaitingCheckout({
          waitingCheckoutId: localStorage.getItem('currentWaitingCheckoutId') || undefined,
          status: isCheckoutRoute ? 'checkout_started' : 'in_cart',
          customer: {
            fullName: user.fullName,
            email: user.email,
            phone: user.phone
          },
          items: items.map(i => ({
            productId: i.productId,
            name: i.name,
            price: i.discountPrice || i.price,
            quantity: i.quantity,
            size: i.size,
            color: i.color,
            image: i.image
          }))
        }).then((res: any) => {
          if (res?.success && res?.data?._id) {
            localStorage.setItem('currentWaitingCheckoutId', res.data._id);
          }
        }).catch(() => {});
      } else if (prevItemCountRef.current > 0) {
        prevItemCountRef.current = 0;
        // Only clear waiting cart if currentWaitingCheckoutId wasn't already cleared by payment completion
        if (localStorage.getItem('currentWaitingCheckoutId')) {
          apiService.removeWaitingCart().catch(() => {});
          localStorage.removeItem('currentWaitingCheckoutId');
        }
      }
    }, 600);

    return () => clearTimeout(timer);
  }, [user?._id, items]);

  const addToCart = (item: Omit<CartItem, 'quantity'>) => {
    setItems(current => {
      const existing = current.find(i =>
        i.productId === item.productId && i.size === item.size && i.color === item.color
      );

      if (existing) {
        return current.map(i =>
          i.productId === item.productId && i.size === item.size && i.color === item.color
            ? { ...i, quantity: i.quantity + 1 }
            : i
        );
      }
      return [...current, { ...item, quantity: 1 }];
    });
  };

  const removeFromCart = (productId: string, size: string, color?: string) => {
    setItems(current =>
      current.filter(i => !(i.productId === productId && i.size === size && i.color === color))
    );
  };

  const updateQuantity = (productId: string, size: string, quantity: number, color?: string) => {
    if (quantity <= 0) {
      removeFromCart(productId, size, color);
      return;
    }

    setItems(current =>
      current.map(i =>
        i.productId === productId && i.size === size && i.color === color
          ? { ...i, quantity }
          : i
      )
    );
  };

  const clearCart = () => {
    setItems([]);
  };

  const getItemQuantity = (productId: string, size: string, color?: string): number => {
    const item = items.find(i =>
      i.productId === productId && i.size === size && i.color === color
    );
    return item ? item.quantity : 0;
  };

  const cartTotal = items.reduce((sum, item) => {
    const price = item.discountPrice || item.price;
    return sum + (price * item.quantity);
  }, 0);

  const cartCount = items.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <CartContext.Provider value={{
      items,
      addToCart,
      removeFromCart,
      updateQuantity,
      clearCart,
      cartTotal,
      cartCount,
      getItemQuantity
    }}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const context = useContext(CartContext);
  if (context === undefined) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
}