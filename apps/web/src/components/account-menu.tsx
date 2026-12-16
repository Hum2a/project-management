import { Check, LogOut, Settings, UserRound } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useSession } from "@/lib/session";

/** Signed-in person, account switcher, settings and sign-out. Hidden when sign-in is off. */
export function AccountMenu() {
  const { session, signOut, switchAccount } = useSession();
  if (session.status !== "signed-in") return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-1.5" aria-label={`Account: ${session.account.name}`}>
          <UserRound className="size-4" />
          <span className="hidden max-w-40 truncate sm:inline">{session.account.name}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="space-y-0.5">
          <span className="block truncate text-sm font-medium">{session.user.email}</span>
          <span className="block text-xs font-normal capitalize text-muted-foreground">{session.account.role}</span>
        </DropdownMenuLabel>
        {session.accounts.length > 1 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Switch account</DropdownMenuLabel>
            {session.accounts.map((account) => (
              <DropdownMenuItem
                key={account.id}
                onSelect={() => {
                  if (account.id !== session.account.id) void switchAccount(account.id);
                }}
              >
                <Check className={account.id === session.account.id ? "size-4" : "size-4 opacity-0"} />
                <span className="truncate">{account.name}</span>
              </DropdownMenuItem>
            ))}
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/settings/account">
            <Settings className="size-4" />
            Account settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void signOut(false)}>
          <LogOut className="size-4" />
          Sign out
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void signOut(true)}>
          <LogOut className="size-4" />
          Sign out everywhere
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
