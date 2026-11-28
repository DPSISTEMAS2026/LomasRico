'use client';

import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { CartItem } from '../types';
import { trackMeta } from '../lib/metaPixel';

export const CART_STORAGE = 'lr_cart';
const CART_TTL_MS = 6 * 60 * 60_000;

interface CartContextType {
    items: CartItem[];
    addToCart: (item: Omit<CartItem, 'tempId'>) => void;
    removeFromCart: (tempId: string) => void;
    updateQuantity: (tempId: string, quantity: number) => void;
    clearCart: () => void;
    total: number;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export const CartProvider = ({ children }: { children: ReactNode }) => {
    const [items, setItems] = useState<CartItem[]>([]);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(CART_STORAGE) || 'null');
            if (saved && Array.isArray(saved.items) && Date.now() - Number(saved.at) < CART_TTL_MS) {
                setItems(saved.items);
            } else {
                localStorage.removeItem(CART_STORAGE);
            }
        } catch {
            localStorage.removeItem(CART_STORAGE);
        }
        setLoaded(true);
    }, []);

    useEffect(() => {
        if (!loaded) return;
        if (items.length) localStorage.setItem(CART_STORAGE, JSON.stringify({ at: Date.now(), items }));
        else localStorage.removeItem(CART_STORAGE);
    }, [items, loaded]);

    const addToCart = (newItem: Omit<CartItem, 'tempId'>) => {
        const tempId = Math.random().toString(36).substring(7);
        setItems(prev => [...prev, { ...newItem, tempId }]);
        const quantity = Math.max(1, Number(newItem.quantity) || 1);
        trackMeta('AddToCart', {
            content_ids: [newItem.productId],
            content_name: newItem.name,
            content_type: 'product',
            currency: 'CLP',
            value: Math.round(Number(newItem.price) * quantity),
            contents: [{ id: newItem.productId, quantity, item_price: Number(newItem.price) }],
        });
    };

    const removeFromCart = (tempId: string) => {
        setItems(prev => prev.filter(i => i.tempId !== tempId));
    };

    const updateQuantity = (tempId: string, quantity: number) => {
        if (quantity <= 0) {
            removeFromCart(tempId);
            return;
        }
        setItems(prev => prev.map(item =>
            item.tempId === tempId ? { ...item, quantity } : item
        ));
    };

    const clearCart = () => {
        setItems([]);
    };

    const total = items.reduce((acc, item) => acc + (item.price * item.quantity), 0);

    return (
        <CartContext.Provider value={{ items, addToCart, removeFromCart, updateQuantity, clearCart, total }}>
            {children}
        </CartContext.Provider>
    );
};

export const useCart = () => {
    const context = useContext(CartContext);
    if (!context) throw new Error('useCart must be used within a CartProvider');
    return context;
};
