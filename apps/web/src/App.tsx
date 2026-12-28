import { Routes, Route, Navigate } from 'react-router-dom';
import { LoginPage } from './pages/LoginPage.js';
import { RegisterPage } from './pages/RegisterPage.js';
import { MfaPage } from './pages/MfaPage.js';
import { OidcCallbackPage } from './pages/OidcCallbackPage.js';
import { DashboardPage } from './pages/DashboardPage.js';
import { PatientsPage } from './pages/PatientsPage.js';
import { PatientDetailPage } from './pages/PatientDetailPage.js';
import { AlertsPage } from './pages/AlertsPage.js';
import { MessagesPage } from './pages/MessagesPage.js';
import { TrendsPage } from './pages/TrendsPage.js';
import { ReportsPage } from './pages/ReportsPage.js';
import { AdminPage } from './pages/AdminPage.js';
import { CohortPage } from './pages/CohortPage.js';
import { NotFoundPage } from './pages/NotFoundPage.js';
import { AuthGuard } from './components/AuthGuard.js';
import { AppShell } from './components/AppShell.js';
import { PageBoundaryOutlet } from './components/PageErrorBoundary.js';

export function App() {
  return (
    <Routes>
      {/* Public */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/mfa" element={<MfaPage />} />
      <Route path="/auth/callback" element={<OidcCallbackPage />} />

      {/* Protected — requires authenticated clinician session */}
      <Route element={<AuthGuard />}>
        {/* AppShell provides sidebar + topbar for all protected pages */}
        <Route element={<AppShell />}>
          {/* A page that throws is replaced by a message; the shell stays up */}
          <Route element={<PageBoundaryOutlet />}>
            <Route index element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/patients" element={<PatientsPage />} />
            <Route path="/patients/:patientId" element={<PatientDetailPage />} />
            <Route path="/alerts" element={<AlertsPage />} />
            <Route path="/messages" element={<MessagesPage />} />
            <Route path="/trends" element={<TrendsPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/cohort" element={<CohortPage />} />
            <Route path="/admin" element={<AdminPage />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
