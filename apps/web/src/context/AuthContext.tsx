'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { User } from '../types';

import {
    loginWithGoogle as apiLoginWithGoogle,
    loginWithEmail as apiLoginWithEmail,
    registerUser as apiRegisterUser,
    fetchCurrentUser,
    updateUserProfile,
    verifyEmail as apiVerifyEmail,
    changeUserPassword
} from '../services/api';
import { quietError } from '../lib/quietLog';

// Claves EXCLUSIVAS para la web de clientes.
// Son intencionalmente distintas a las del panel interno (lr_user / lr_token)
// para evitar que el login del staff se "cuele" en la sesión del cliente.
const STORAGE_KEY_USER = 'web_customer_user';
const STORAGE_KEY_TOKEN = 'web_customer_token';

interface AuthContextType {
    user: User | null;
    isLoggedIn: boolean;
    loginWithGoogle: (token: string) => Promise<void>;
    loginWithEmail: (data: any) => Promise<void>;
    register: (data: any) => Promise<any>;
    verifyEmail: (email: string, code: string) => Promise<void>;
    refreshUser: () => Promise<User | null>;
    updateProfile: (data: any) => Promise<void>;
    changePassword: (data: any) => Promise<void>;
    logout: () => void;
    loading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [user, setUser] = useState<User | null>(null);
    const [loading, setLoading] = useState(true);

    const refreshUser = useCallback(async (): Promise<User | null> => {
        const token = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_TOKEN) : null;
        if (!token) return null;
        try {
            const fresh = await fetchCurrentUser(token);
            if (fresh) {
                setUser(fresh);
                localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(fresh));
                return fresh;
            }
            return null;
        } catch (err: any) {
            if (err?.status === 401 || err?.status === 403) {
                setUser(null);
                localStorage.removeItem(STORAGE_KEY_USER);
                localStorage.removeItem(STORAGE_KEY_TOKEN);
            }
            return null;
        }
    }, []);

    useEffect(() => {
        // LIMPIEZA DE SEGURIDAD: Borrar cualquier sesión del panel interno que 
        // haya quedado guardada en el navegador (lr_user / lr_token).
        // La web de clientes usa claves propias (web_customer_*) para estar aislada.
        localStorage.removeItem('lr_user');
        localStorage.removeItem('lr_token');

        // Leer SOLO desde las claves propias de la web
        const storedUser = localStorage.getItem(STORAGE_KEY_USER);
        if (storedUser) {
            try {
                setUser(JSON.parse(storedUser));
            } catch {
                localStorage.removeItem(STORAGE_KEY_USER);
            }
        }
        setLoading(false);
        void refreshUser();

        // Load Google Identity Services script
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        document.body.appendChild(script);

        return () => {
            document.body.removeChild(script);
        };
    }, [refreshUser]);

    const loginWithGoogle = async (token: string) => {
        try {
            const { user: dbUser, accessToken } = await apiLoginWithGoogle(token);
            setUser(dbUser);
            localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(dbUser));
            localStorage.setItem(STORAGE_KEY_TOKEN, accessToken);
        } catch (error) {
            quietError('Auth Error:', error);
            throw error;
        }
    };

    const loginWithEmail = async (data: any) => {
        try {
            const { user: dbUser, accessToken } = await apiLoginWithEmail(data);
            setUser(dbUser);
            localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(dbUser));
            localStorage.setItem(STORAGE_KEY_TOKEN, accessToken);
        } catch (error) {
            throw error;
        }
    };

    const register = async (data: any) => {
        try {
            const response = await apiRegisterUser(data);
            const { user: dbUser, accessToken } = response;
            setUser(dbUser);
            localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(dbUser));
            localStorage.setItem(STORAGE_KEY_TOKEN, accessToken);
            return {
                requiresVerification: response.requiresVerification !== false,
                codeSent: !!response.codeSent,
                warning: response.warning,
                email: data.email,
            };
        } catch (error) {
            throw error;
        }
    };

    const verifyEmail = async (email: string, code: string) => {
        try {
            const res = await apiVerifyEmail(email, code);
            if (res?.user) {
                setUser(res.user);
                localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(res.user));
            }
        } catch (error) {
            throw error;
        }
    };

    const updateProfile = async (data: any) => {
        try {
            const token = localStorage.getItem(STORAGE_KEY_TOKEN);
            if (!token) throw new Error('No auth token');

            const updatedUser = await updateUserProfile(token, data);
            const newUser = { ...user!, ...updatedUser };
            setUser(newUser);
            localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(newUser));
        } catch (error) {
            throw error;
        }
    };

    const changePassword = async (data: any) => {
        try {
            const token = localStorage.getItem(STORAGE_KEY_TOKEN);
            if (!token) throw new Error('No auth token');
            await changeUserPassword(token, data);
        } catch (error) {
            throw error;
        }
    };

    const logout = () => {
        setUser(null);
        localStorage.removeItem(STORAGE_KEY_USER);
        localStorage.removeItem(STORAGE_KEY_TOKEN);
    };

    return (
        <AuthContext.Provider value={{
            user,
            isLoggedIn: !!user,
            loginWithGoogle,
            loginWithEmail,
            register,
            verifyEmail,
            refreshUser,
            updateProfile,
            changePassword,
            logout,
            loading
        }}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => {
    const context = useContext(AuthContext);
    if (!context) throw new Error('useAuth must be used within an AuthProvider');
    return context;
};
