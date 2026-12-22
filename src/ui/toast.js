/**
 * Sistema de notificaciones y diálogos basado en SweetAlert2.
 * Exporta:
 *   - Toast (success/error/warning/info) · notificaciones efímeras
 *   - Confirm.ask({title, text, variant, ...}) · diálogo modal de confirmación
 *   - Confirm.pedirTexto({title, label, ...}) · diálogo con texto obligatorio
 */

import Swal from 'sweetalert2';

const ToastMixin = Swal.mixin({
  toast: true,
  position: 'top-end',
  showConfirmButton: false,
  timer: 3500,
  timerProgressBar: true,
  didOpen: (toast) => {
    toast.addEventListener('mouseenter', Swal.stopTimer);
    toast.addEventListener('mouseleave', Swal.resumeTimer);
  }
});

export const Toast = {
  success: (title, message) => ToastMixin.fire({ icon: 'success', title, text: message }),
  error:   (title, message) => ToastMixin.fire({ icon: 'error',   title, text: message, timer: 5000 }),
  warning: (title, message) => ToastMixin.fire({ icon: 'warning', title, text: message }),
  info:    (title, message) => ToastMixin.fire({ icon: 'info',    title, text: message })
};

export const Confirm = {
  /**
   * Diálogo de confirmación. Retorna Promise<boolean>.
   * Uso: const ok = await Confirm.ask({ title: '...', text: '...', variant: 'danger' });
   */
  async ask({ title, text = '', variant = 'primary', confirmText = 'Continuar', cancelText = 'Cancelar' }) {
    // primary: amarillo Metalium con texto azul (dic. 2026; ver brand.css "swal-btn-amarillo")
    const colors = { primary: '#FFC300', danger: '#dc2626', success: '#16a34a' };
    const result = await Swal.fire({
      title,
      text,
      icon: variant === 'danger' ? 'warning' : 'question',
      showCancelButton: true,
      confirmButtonText: confirmText,
      cancelButtonText: cancelText,
      confirmButtonColor: colors[variant] || colors.primary,
      cancelButtonColor: '#6b7280',
      customClass: (colors[variant] ? variant : 'primary') === 'primary' ? { confirmButton: 'swal-btn-amarillo' } : undefined,
      reverseButtons: true
    });
    return result.isConfirmed;
  },

  /**
   * Diálogo con un texto OBLIGATORIO (dic. 2026: motivo al rechazar).
   * Retorna Promise<string|null>: el texto escrito, o null si canceló.
   */
  async pedirTexto({ title, text = '', label = '', placeholder = '', variant = 'danger', confirmText = 'Continuar', cancelText = 'Cancelar', requiredMsg = 'Escribe el motivo para continuar.', maxLength = 1000 }) {
    const colors = { primary: '#FFC300', danger: '#dc2626', success: '#16a34a' };
    const result = await Swal.fire({
      title,
      text,
      icon: 'warning',
      input: 'textarea',
      inputLabel: label,
      inputPlaceholder: placeholder,
      inputAttributes: { maxlength: String(maxLength), 'aria-label': label || title },
      inputValidator: (v) => (!v || !v.trim() ? requiredMsg : undefined),
      showCancelButton: true,
      confirmButtonText: confirmText,
      cancelButtonText: cancelText,
      confirmButtonColor: colors[variant] || colors.danger,
      cancelButtonColor: '#6b7280',
      customClass: variant === 'primary' ? { confirmButton: 'swal-btn-amarillo' } : undefined,
      reverseButtons: true
    });
    return result.isConfirmed ? String(result.value).trim() : null;
  }
};
