import { Navigate, Route, Routes } from "react-router-dom";

import { Layout } from "./components/Layout";
import { Audit } from "./pages/Audit";
import { Controls } from "./pages/Controls";
import { History } from "./pages/History";
import { Integration } from "./pages/Integration";
import { Login } from "./pages/Login";
import { RuleEditor } from "./pages/RuleEditor";
import { Rules } from "./pages/Rules";
import { Sites } from "./pages/Sites";

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Layout />}>
        <Route index element={<Controls />} />
        <Route path="regras" element={<Rules />} />
        <Route path="regras/nova" element={<RuleEditor />} />
        <Route path="regras/:id" element={<RuleEditor />} />
        <Route path="sites" element={<Sites />} />
        <Route path="historico" element={<History />} />
        <Route path="auditoria" element={<Audit />} />
        <Route path="integracao" element={<Integration />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
