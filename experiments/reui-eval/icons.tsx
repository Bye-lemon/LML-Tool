import type { ComponentProps } from 'react';
import { RefreshCwIcon, CircleAlertIcon, GripVerticalIcon, ChevronDownIcon, EllipsisVerticalIcon, XIcon, PlusIcon, CopyIcon, UngroupIcon, Trash2Icon, ListFilterIcon, FolderPlusIcon, ListFilterPlusIcon, ChevronRightIcon, CornerDownRightIcon, ArrowLeftRightIcon, LayersIcon, SlidersHorizontalIcon, CheckIcon, LoaderCircleIcon, MinusIcon, RotateCwIcon, ChevronLeftIcon, ChevronsUpDownIcon } from 'lucide-react';
const icons = { RefreshCwIcon, CircleAlertIcon, GripVerticalIcon, ChevronDownIcon, EllipsisVerticalIcon, XIcon, PlusIcon, CopyIcon, UngroupIcon, Trash2Icon, ListFilterIcon, FolderPlusIcon, ListFilterPlusIcon, ChevronRightIcon, CornerDownRightIcon, ArrowLeftRightIcon, LayersIcon, SlidersHorizontalIcon, CheckIcon, LoaderCircleIcon, MinusIcon, RotateCwIcon, ChevronLeftIcon, ChevronsUpDownIcon };
export function IconPlaceholder({lucide, tabler: _t, hugeicons: _h, phosphor: _p, remixicon: _r, ...props}: ComponentProps<typeof PlusIcon> & {lucide: string; tabler?: string; hugeicons?: string; phosphor?: string; remixicon?: string}) {
  const Icon = icons[lucide as keyof typeof icons] ?? icons[`${lucide}Icon` as keyof typeof icons] ?? PlusIcon;
  return <Icon {...props} />;
}
