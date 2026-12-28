'use client';

import { EmployeeSuggestInput } from '@/components/EmployeePicker';
import { SANTE_MONTH_NAMES } from '@/lib/sante-utils';
import {
  isSickAttestationYes,
  normalizeSickMatricule,
  normalizeSickYesNo,
  parseIsoDateParts,
  SICK_LEAVE_PROVENANCES,
} from '@/lib/sick-leave-utils';
import type { SickLeaveBalanceInput } from '@/lib/sick-leave-types';
import type { Employee } from '@/lib/types';

interface Props {
  title: string;
  value: SickLeaveBalanceInput;
  employees: Employee[];
  years: number[];
  saving?: boolean;
  onChange: (next: SickLeaveBalanceInput) => void;
  onClose: () => void;
  onSubmit: () => void;
}

function applyStartDate(value: SickLeaveBalanceInput, startDate: string): SickLeaveBalanceInput {
  const parts = parseIsoDateParts(startDate);
  return {
    ...value,
    startDate,
    endDate: value.endDate && value.endDate >= startDate ? value.endDate : startDate,
    year: parts?.year || value.year,
    month: parts?.month || value.month,
  };
}

export default function SickLeaveDataModal({
  title,
  value,
  employees,
  years,
  saving = false,
  onChange,
  onClose,
  onSubmit,
}: Props) {
  const attestationOui = isSickAttestationYes(value.attestationImported);
  const confirmationOui = normalizeSickYesNo(value.confirmation) === 'Oui';
  const yearOptions = [...new Set([...years, value.year, new Date().getFullYear()])].sort((a, b) => b - a);
  const linkedEmployee = employees.find(
    (employee) =>
      normalizeSickMatricule(employee.matricule) === normalizeSickMatricule(value.matricule)
      && employee.nom === value.nom,
  );
  const employeeLocked = Boolean(linkedEmployee);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal modal-form sante-visit-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{title}</h3>
          <button type="button" className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div className="form-grid">
            <div className="form-group form-group-full">
              <label>Agent</label>
              <EmployeeSuggestInput
                employees={employees}
                value={value.nom}
                onChange={(nom) => onChange({ ...value, nom })}
                onEmployeeSelect={(employee) => onChange({
                  ...value,
                  matricule: employee.matricule,
                  nom: employee.nom,
                  department: employee.departement || value.department,
                  site: employee.localisation || value.site,
                })}
                placeholder="Nom ou matricule…"
              />
            </div>
            <div className="form-group">
              <label>Matricule</label>
              <input
                value={value.matricule}
                disabled={employeeLocked}
                onChange={(e) => onChange({ ...value, matricule: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>Site</label>
              <input
                value={value.site}
                onChange={(e) => onChange({ ...value, site: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>Département</label>
              <input
                value={value.department}
                disabled={employeeLocked}
                onChange={(e) => onChange({ ...value, department: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>Date de début</label>
              <input
                type="date"
                value={value.startDate}
                onChange={(e) => onChange(applyStartDate(value, e.target.value))}
              />
            </div>
            <div className="form-group">
              <label>Date de fin</label>
              <input
                type="date"
                value={value.endDate}
                min={value.startDate || undefined}
                onChange={(e) => onChange({ ...value, endDate: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>Année</label>
              <select
                value={value.year}
                onChange={(e) => onChange({ ...value, year: Number(e.target.value) })}
              >
                {yearOptions.map((year) => (
                  <option key={year} value={year}>{year}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label>Mois</label>
              <select
                value={value.month}
                onChange={(e) => onChange({ ...value, month: Number(e.target.value) })}
              >
                {SANTE_MONTH_NAMES.map((label, index) => (
                  <option key={label} value={index + 1}>{label}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label>Jours SL</label>
              <input
                type="number"
                step="0.5"
                value={value.days}
                onChange={(e) => onChange({ ...value, days: e.target.value === '' ? 0 : Number(e.target.value) })}
              />
              <p className="sante-linked-hint">Valeur négative si le congé a été pris (ex. −2).</p>
            </div>
            <div className="form-group">
              <label>Attestation</label>
              <select
                value={attestationOui ? 'Oui' : 'Non'}
                onChange={(e) => onChange({ ...value, attestationImported: e.target.value })}
              >
                <option value="Non">Non</option>
                <option value="Oui">Oui</option>
              </select>
            </div>
            <div className="form-group">
              <label>Hôpital</label>
              <input
                value={value.hospital}
                onChange={(e) => onChange({ ...value, hospital: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label>Confirmation sick leave</label>
              <select
                value={confirmationOui ? 'Oui' : 'Non'}
                onChange={(e) => onChange({ ...value, confirmation: e.target.value })}
              >
                <option value="Non">Non</option>
                <option value="Oui">Oui</option>
              </select>
            </div>
            <div className="form-group">
              <label>Provenance</label>
              <select
                value={value.provenance || ''}
                onChange={(e) => onChange({ ...value, provenance: e.target.value })}
              >
                <option value="">—</option>
                {SICK_LEAVE_PROVENANCES.map((item) => (
                  <option key={item} value={item}>{item}</option>
                ))}
              </select>
            </div>
            <div className="form-group form-group-full">
              <label>Observations</label>
              <input
                value={value.observations}
                onChange={(e) => onChange({ ...value, observations: e.target.value })}
              />
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Annuler</button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={onSubmit}>
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </div>
      </div>
    </div>
  );
}
