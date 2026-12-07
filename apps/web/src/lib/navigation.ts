import {
  Activity, AudioLines, Bot, Brain, ChartNoAxesCombined, LayoutDashboard,
  LibraryBig, MessagesSquare, Network, Settings2, type LucideIcon,
} from "lucide-react";

export type NavItem = { label: string; href: string; icon: LucideIcon; description: string };

export const navigation: NavItem[] = [
  { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard, description: "Your workspace at a glance" },
  { label: "Conversations", href: "/conversations", icon: MessagesSquare, description: "Chat history and tasks" },
  { label: "AgentOS", href: "/agents", icon: Bot, description: "Specialist agents" },
  { label: "Workflow Studio", href: "/workflows", icon: Network, description: "Design repeatable workflows" },
  { label: "Memory Core", href: "/memory", icon: Brain, description: "Curated workspace memory" },
  { label: "Knowledge Workspace", href: "/knowledge", icon: LibraryBig, description: "Documents and knowledge" },
  { label: "Voice Interface", href: "/voice", icon: AudioLines, description: "Voice interaction" },
  { label: "Execution Engine", href: "/executions", icon: Activity, description: "Task execution history" },
  { label: "Intelligence Analytics", href: "/analytics", icon: ChartNoAxesCombined, description: "Usage and performance" },
  { label: "Settings", href: "/settings", icon: Settings2, description: "Workspace settings" },
];
