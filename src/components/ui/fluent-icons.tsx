import * as React from "react";
import { cn } from "@/lib/utils";

export type FluentIconProps = React.HTMLAttributes<HTMLSpanElement> & {
  size?: number | string;
  color?: string;
  strokeWidth?: number | string;
  absoluteStrokeWidth?: boolean;
};

export type FluentIconComponent = React.ComponentType<FluentIconProps>;

function createFluentIcon(displayName: string, code: number): FluentIconComponent {
  const Icon = (props: FluentIconProps) => {
    const {
      size,
      strokeWidth: _strokeWidth,
      absoluteStrokeWidth: _absoluteStrokeWidth,
      className,
      style,
      children: _children,
      "aria-hidden": ariaHidden,
      "aria-label": ariaLabel,
      ...rest
    } = props;
    const labelled = ariaLabel !== undefined || props["aria-labelledby"] !== undefined;
    const dimensions = size === undefined ? undefined : { width: size, height: size };
    const styleWithGlyph = {
      ...dimensions,
      ...(size === undefined ? undefined : { fontSize: size }),
      ...style,
      "--fluent-glyph": `"\\${code.toString(16)} "`,
    } as React.CSSProperties;
    return (
      <span
        {...rest}
        role={labelled ? "img" : undefined}
        aria-hidden={ariaHidden ?? (labelled ? undefined : true)}
        aria-label={ariaLabel}
        className={cn("fluent-icon shrink-0", className)}
        style={styleWithGlyph}
      />
    );
  };
  Icon.displayName = displayName;
  return Icon;
}

export const Download = createFluentIcon("Download", 0xe896);
export const RotateCcw = createFluentIcon("RotateCcw", 0xe7a7);
export const Trash2 = createFluentIcon("Trash2", 0xe74d);
export const RefreshCw = createFluentIcon("RefreshCw", 0xe72c);
export const Plus = createFluentIcon("Plus", 0xe710);
export const Copy = createFluentIcon("Copy", 0xe8c8);
export const AlertTriangle = createFluentIcon("AlertTriangle", 0xe7ba);
export const Search = createFluentIcon("Search", 0xe721);
export const FileText = createFluentIcon("FileText", 0xe8a5);
export const Check = createFluentIcon("Check", 0xe73e);
export const ChevronRight = createFluentIcon("ChevronRight", 0xe76c);
export const X = createFluentIcon("X", 0xe711);
export const FileCode = createFluentIcon("FileCode", 0xe943);
export const LoaderCircle = createFluentIcon("LoaderCircle", 0xe72c);
export const ChevronDown = createFluentIcon("ChevronDown", 0xe70d);
export const TriangleAlert = createFluentIcon("TriangleAlert", 0xe7ba);
export const ChevronLeft = createFluentIcon("ChevronLeft", 0xe76b);
export const Play = createFluentIcon("Play", 0xe768);
export const ArrowUp = createFluentIcon("ArrowUp", 0xe74a);
export const ExternalLink = createFluentIcon("ExternalLink", 0xe8a7);
export const History = createFluentIcon("History", 0xe81c);
export const Square = createFluentIcon("Square", 0xe739);
export const ArrowRight = createFluentIcon("ArrowRight", 0xe72a);
export const Info = createFluentIcon("Info", 0xe946);
export const FolderOpen = createFluentIcon("FolderOpen", 0xe838);
export const ArrowDown = createFluentIcon("ArrowDown", 0xe74b);
export const Eye = createFluentIcon("Eye", 0xe7b3);
export const ImagePlus = createFluentIcon("ImagePlus", 0xeb9f);
export const ShieldCheck = createFluentIcon("ShieldCheck", 0xe73e);
export const Terminal = createFluentIcon("Terminal", 0xe756);
export const CheckCircle2 = createFluentIcon("CheckCircle2", 0xe73e);
export const Wrench = createFluentIcon("Wrench", 0xe90f);
export const List = createFluentIcon("List", 0xe8fd);
export const KeyRound = createFluentIcon("KeyRound", 0xe8d7);
export const FileCode2 = createFluentIcon("FileCode2", 0xe943);
export const Sparkles = createFluentIcon("Sparkles", 0xe735);
export const Settings2 = createFluentIcon("Settings2", 0xe713);
export const ArrowUpDown = createFluentIcon("ArrowUpDown", 0xe8cb);
export const ListChecks = createFluentIcon("ListChecks", 0xe9d5);
export const Minus = createFluentIcon("Minus", 0xe738);
export const ImageIcon = createFluentIcon("ImageIcon", 0xeb9f);
export const Images = createFluentIcon("Images", 0xe91b);
export const EyeOff = createFluentIcon("EyeOff", 0xe7b4);
export const Paintbrush = createFluentIcon("Paintbrush", 0xe790);
export const Pencil = createFluentIcon("Pencil", 0xe70f);
export const SlidersHorizontal = createFluentIcon("SlidersHorizontal", 0xe9e9);
export const Database = createFluentIcon("Database", 0xe8e5);
export const Sun = createFluentIcon("Sun", 0xe706);
export const Moon = createFluentIcon("Moon", 0xe708);
export const Boxes = createFluentIcon("Boxes", 0xe7b8);
export const Braces = createFluentIcon("Braces", 0xe943);
export const MousePointer2 = createFluentIcon("MousePointer2", 0xe8b0);
export const RotateCw = createFluentIcon("RotateCw", 0xe7a6);
export const FileImage = createFluentIcon("FileImage", 0xeb9f);
export const ZoomIn = createFluentIcon("ZoomIn", 0xe71e);
export const ZoomOut = createFluentIcon("ZoomOut", 0xe71f);
export const CircleHelp = createFluentIcon("CircleHelp", 0xe897);
export const MoreHorizontal = createFluentIcon("MoreHorizontal", 0xe712);
export const Circle = createFluentIcon("Circle", 0xea3a);
export const Upload = createFluentIcon("Upload", 0xe898);
export const CircleAlert = createFluentIcon("CircleAlert", 0xe7ba);
export const Layers = createFluentIcon("Layers", 0xe7b8);
export const Keyboard = createFluentIcon("Keyboard", 0xe765);
export const Camera = createFluentIcon("Camera", 0xe722);
export const ChartColumn = createFluentIcon("ChartColumn", 0xe9d2);
export const ClipboardCheck = createFluentIcon("ClipboardCheck", 0xe9d5);
export const FileSpreadsheet = createFluentIcon("FileSpreadsheet", 0xe9d5);
export const Globe = createFluentIcon("Globe", 0xe774);
export const Network = createFluentIcon("Network", 0xe968);
export const Palette = createFluentIcon("Palette", 0xe790);
export const AlertCircle = createFluentIcon("AlertCircle", 0xe7ba);
export const Save = createFluentIcon("Save", 0xe74e);
export const Shield = createFluentIcon("Shield", 0xe730);
export const AudioLines = createFluentIcon("AudioLines", 0xe720);
export const FileDiff = createFluentIcon("FileDiff", 0xe8a5);
export const GitPullRequestArrow = createFluentIcon("GitPullRequestArrow", 0xe8cb);
export const ArrowUpRight = createFluentIcon("ArrowUpRight", 0xe72a);
export const Timer = createFluentIcon("Timer", 0xe916);
export const Waypoints = createFluentIcon("Waypoints", 0xe968);
export const Sparkle = createFluentIcon("Sparkle", 0xe735);
export const CircleDot = createFluentIcon("CircleDot", 0xe91f);
export const CircleSlash = createFluentIcon("CircleSlash", 0xe711);
export const FolderTree = createFluentIcon("FolderTree", 0xe8b7);
export const XCircle = createFluentIcon("XCircle", 0xe711);
export const Star = createFluentIcon("Star", 0xe735);
export const Eraser = createFluentIcon("Eraser", 0xe75c);
export const Maximize2 = createFluentIcon("Maximize2", 0xe740);
export const Cpu = createFluentIcon("Cpu", 0xe950);
export const Workflow = createFluentIcon("Workflow", 0xe8fd);
export const ChevronsLeft = createFluentIcon("ChevronsLeft", 0xe76b);
export const ChevronsRight = createFluentIcon("ChevronsRight", 0xe76c);
export const Cloud = createFluentIcon("Cloud", 0xe753);
export const Monitor = createFluentIcon("Monitor", 0xe7f4);
export const Code2 = createFluentIcon("Code2", 0xe943);
export const Folder = createFluentIcon("Folder", 0xe8b7);
export const Activity = createFluentIcon("Activity", 0xe9d9);
export const ImageOff = createFluentIcon("ImageOff", 0xeb9f);
export const LayoutGrid = createFluentIcon("LayoutGrid", 0xe8fd);
export const Expand = createFluentIcon("Expand", 0xe740);
export const Share2 = createFluentIcon("Share2", 0xe72d);
export const ChevronUp = createFluentIcon("ChevronUp", 0xe70e);
export const Home = createFluentIcon("Home", 0xe80f);
export const Settings = createFluentIcon("Settings", 0xe713);
export const Image = createFluentIcon("Image", 0xeb9f);
export const Loader2 = createFluentIcon("Loader2", 0xe72c);
export const Aperture = createFluentIcon("Aperture", 0xe91b);
export const Store = createFluentIcon("Store", 0xe719);
export const Container = createFluentIcon("Container", 0xe7b8);
export const Gauge = createFluentIcon("Gauge", 0xe9d2);
export const BrainCircuit = createFluentIcon("BrainCircuit", 0xe950);
export const ChartNoAxesCombined = createFluentIcon("ChartNoAxesCombined", 0xe9d2);
export const ScanSearch = createFluentIcon("ScanSearch", 0xe721);
export const ImageMinus = createFluentIcon("ImageMinus", 0xeb9f);
export const Blend = createFluentIcon("Blend", 0xe790);
export const BoxSelect = createFluentIcon("BoxSelect", 0xe739);
export const ChartScatter = createFluentIcon("ChartScatter", 0xe9d2);
export const Diff = createFluentIcon("Diff", 0xe8a5);
export const Link2 = createFluentIcon("Link2", 0xe71b);
export const MemoryStick = createFluentIcon("MemoryStick", 0xe950);
export const Move = createFluentIcon("Move", 0xe7c2);
export const Package = createFluentIcon("Package", 0xe7b8);
export const Puzzle = createFluentIcon("Puzzle", 0xe710);
export const Regex = createFluentIcon("Regex", 0xe943);
export const Scan = createFluentIcon("Scan", 0xe8b7);
export const Server = createFluentIcon("Server", 0xe950);
export const Shapes = createFluentIcon("Shapes", 0xe7b8);
export const TableProperties = createFluentIcon("TableProperties", 0xe9d5);
export const Type = createFluentIcon("Type", 0xe8d2);
export const Unplug = createFluentIcon("Unplug", 0xe968);
export const WholeWord = createFluentIcon("WholeWord", 0xe8a5);
export const Crosshair = createFluentIcon("Crosshair", 0xe8b0);
export const GripVertical = createFluentIcon("GripVertical", 0xe8fd);
export const BarChart3 = createFluentIcon("BarChart3", 0xe9d2);
export const FileCheck2 = createFluentIcon("FileCheck2", 0xe73e);
export const FileType = createFluentIcon("FileType", 0xe8a5);
export const ListFilter = createFluentIcon("ListFilter", 0xe9d5);
export const Presentation = createFluentIcon("Presentation", 0xe8a5);
export const Wand2 = createFluentIcon("Wand2", 0xe790);
export const ArrowUpCircle = createFluentIcon("ArrowUpCircle", 0xe74a);
export const Power = createFluentIcon("Power", 0xe7e8);
export const PowerOff = createFluentIcon("PowerOff", 0xe7e8);
export const ServerCrash = createFluentIcon("ServerCrash", 0xe950);
export const ClipboardPaste = createFluentIcon("ClipboardPaste", 0xe77f);
export const FlaskConical = createFluentIcon("FlaskConical", 0xe9d9);
export const BriefcaseBusiness = createFluentIcon("BriefcaseBusiness", 0xe821);
export const House = createFluentIcon("House", 0xe80f);
export const Pipette = createFluentIcon("Pipette", 0xe790);
export const ImageDown = createFluentIcon("ImageDown", 0xeb9f);
export const Bookmark = createFluentIcon("Bookmark", 0xe8a4);
export const Globe2 = createFluentIcon("Globe2", 0xe774);
export const ShieldAlert = createFluentIcon("ShieldAlert", 0xe7ba);
export const Skull = createFluentIcon("Skull", 0xe74d);
export const Menu = createFluentIcon("Menu", 0xe700);
export const CircleCheck = createFluentIcon("CircleCheck", 0xe73e);
export const Mic = createFluentIcon("Mic", 0xe720);
export const CameraOff = createFluentIcon("CameraOff", 0xe722);
export const Snowflake = createFluentIcon("Snowflake", 0xe753);

export const ChromeMinimize = createFluentIcon("ChromeMinimize", 0xe921);
export const ChromeMaximize = createFluentIcon("ChromeMaximize", 0xe922);
export const ChromeRestore = createFluentIcon("ChromeRestore", 0xe923);
export const ChromeClose = createFluentIcon("ChromeClose", 0xe8bb);
export const ReportDocument = createFluentIcon("ReportDocument", 0xe9f9);
