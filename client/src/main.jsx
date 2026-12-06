import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import './styles.css';
import { AuthProvider, useAuth } from './auth.jsx';
import { ToastProvider } from './components/ui.jsx';
import Layout, { homePath } from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Tables from './pages/Tables.jsx';
import Order from './pages/Order.jsx';
import Kitchen from './pages/Kitchen.jsx';
import Orders from './pages/Orders.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Reports from './pages/Reports.jsx';
import Menu from './pages/Menu.jsx';
import Expenses from './pages/Expenses.jsx';
import Settings from './pages/Settings.jsx';

function Guard({ perm, children }) {
  const { can } = useAuth();
  return can(perm) ? children : <Navigate to={homePath(can)} replace />;
}

function AppRoutes() {
  const { user, can } = useAuth();
  if (!user) return <Login />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/tables" element={<Guard perm="tables"><Tables /></Guard>} />
        <Route path="/table/:tableId" element={<Guard perm="order"><Order /></Guard>} />
        <Route path="/kitchen" element={<Guard perm="kitchen"><Kitchen /></Guard>} />
        <Route path="/orders" element={<Guard perm="orders"><Orders /></Guard>} />
        <Route path="/dashboard" element={<Guard perm="dashboard"><Dashboard /></Guard>} />
        <Route path="/reports" element={<Guard perm="reports"><Reports /></Guard>} />
        <Route path="/menu" element={<Guard perm="menu"><Menu /></Guard>} />
        <Route path="/expenses" element={<Guard perm="expenses"><Expenses /></Guard>} />
        <Route path="/settings" element={<Guard perm="settings"><Settings /></Guard>} />
        <Route path="*" element={<Navigate to={homePath(can)} replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <ToastProvider><AuthProvider><AppRoutes /></AuthProvider></ToastProvider>
      </BrowserRouter>
    </MotionConfig>
  </StrictMode>
);
