export interface Ec2Detail {
  alias: string;
  id: string;
  state: string;
  private_ip: string;
  public_ip: string;
  type: string;
  availability_zone: string;
  security_groups?: string[];
}

export interface ModalOptions {
  confirmText?: string;
  cancelText?: string;
  okText?: string;
  danger?: boolean;
  value?: string;
  placeholder?: string;
}

export interface ModalsApi {
  showConfirm: (title: string, message: string, options?: ModalOptions) => Promise<boolean>;
  showAlert: (title: string, message: string, options?: ModalOptions) => Promise<void>;
  showPrompt: (title: string, message: string, options?: ModalOptions) => Promise<string | null>;
  showEc2Detail: (detail: Ec2Detail) => Promise<void>;
}
