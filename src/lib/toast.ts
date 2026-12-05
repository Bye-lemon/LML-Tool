import { toast as sdkToast } from "@ui-sdk/react/toast";

export const toast = {
  success(message: string, description?: string) {
    sdkToast.success(message, description ? { description } : undefined);
  },
  error(message: string, description?: string) {
    sdkToast.error(message, description ? { description } : undefined);
  },
  info(message: string, description?: string) {
    sdkToast.info(message, description ? { description } : undefined);
  },
  loading(message: string) {
    return sdkToast.loading(message);
  },
  dismiss(id?: string | number) {
    if (id === undefined) {
      sdkToast.dismiss();
      return;
    }
    sdkToast.dismiss(String(id));
  },
};
