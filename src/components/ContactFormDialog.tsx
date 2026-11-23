import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Send, Loader2 } from "lucide-react";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

interface ContactFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  type?: "continua" | "prigode" | "baroque" | "project";
  projectTitle?: string;
  projectOptions?: string[];
  projectFee?: string;
}

const WEB3FORMS_ACCESS_KEY = import.meta.env.VITE_WEB3FORMS_ACCESS_KEY;

const ContactFormDialog = ({
  open,
  onOpenChange,
  type = "continua",
  projectTitle,
  projectOptions = [],
  projectFee,
}: ContactFormDialogProps) => {
  const titles = {
    continua: "Prijava na tečaj bassa continua",
    prigode: "Povpraševanje – Prigode palčka Piščalčka",
    baroque: "Prijava – Uvod v baročno literaturo",
    project: `Prijava – ${projectTitle || "Izobraževanje"}`,
  };

  const defaultSubjects = {
    continua: "Prijava – Tečaj bassa continua",
    prigode: "Povpraševanje – Prigode palčka Piščalčka",
    baroque: "Prijava – Uvod v baročno literaturo – delavnica s Hagar Girsai",
    project: `Prijava – ${projectTitle || "Izobraževanje"}`,
  };

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [participation, setParticipation] = useState("Aktivno sodelovanje – individualna ura");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (type === "project") {
      setParticipation(projectOptions[0] || "Prijava");
    } else if (type === "baroque") {
      setParticipation("Aktivno sodelovanje – individualna ura");
    }
  }, [type, projectTitle, projectOptions]);

  const handleSend = async () => {
    if (!name.trim() || !email.trim() || (!["baroque", "project"].includes(type) && !message.trim())) {
      toast.error("Prosimo, izpolnite vsa obvezna polja.");
      return;
    }

    setSending(true);

    try {
      const response = await fetch("https://api.web3forms.com/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          access_key: WEB3FORMS_ACCESS_KEY,
          name: name.trim(),
          email: email.trim(),
          subject: subject.trim() || defaultSubjects[type],
          message: type === "project"
            ? `Prijava na projekt: ${projectTitle || ""}\nNačin sodelovanja: ${participation}${projectFee ? `\nKotizacija: ${projectFee}` : ""}`
            : type === "baroque"
              ? `Prijava na izobraževanje: Uvod v baročno literaturo – delavnica s Hagar Girsai\nTermin: Sobota, 28. november 2026, ob 9.30\nLokacija: Mladinski center Vič, Ljubljana\nNačin sodelovanja: ${participation}\nKotizacija: 20 €`
              : message.trim(),
          from_name: "Nova Akademija - Spletna stran",
        }),
      });

      const data = await response.json();

      if (data.success) {
        toast.success("Sporočilo je bilo uspešno poslano!");
        setName("");
        setEmail("");
        setSubject("");
        setMessage("");
        setParticipation("Aktivno sodelovanje – individualna ura");
        onOpenChange(false);
      } else {
        toast.error("Napaka pri pošiljanju. Prosimo, poskusite znova.");
      }
    } catch {
      toast.error("Napaka pri povezavi. Prosimo, poskusite znova.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle className="text-2xl font-bold text-accent">
            {titles[type]}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Izpolnite spodnji obrazec in kliknite "Pošlji". Vaše sporočilo
            bo poslano neposredno na naš e-poštni naslov.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 mt-2">
          <div className="space-y-2">
            <Label htmlFor="contact-name" className="text-foreground">
              Ime in priimek <span className="text-accent">*</span>
            </Label>
            <Input
              id="contact-name"
              placeholder="Vaše ime in priimek"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="bg-background border-border text-foreground placeholder:text-muted-foreground"
              disabled={sending}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="contact-email" className="text-foreground">
              E-pošta <span className="text-accent">*</span>
            </Label>
            <Input
              id="contact-email"
              type="email"
              placeholder="vaš.email@primer.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="bg-background border-border text-foreground placeholder:text-muted-foreground"
              disabled={sending}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="contact-subject" className="text-foreground">
              Zadeva
            </Label>
            <Input
              id="contact-subject"
              placeholder={defaultSubjects[type]}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="bg-background border-border text-foreground placeholder:text-muted-foreground"
              disabled={sending}
            />
          </div>

          {type === "baroque" || type === "project" ? (
            <div className="space-y-3">
              <Label className="text-foreground">
                Način sodelovanja <span className="text-accent">*</span>
              </Label>
              <RadioGroup
                value={participation}
                onValueChange={setParticipation}
                className="gap-3"
              >
                {(type === "baroque"
                  ? ["Aktivno sodelovanje – individualna ura", "Pasivno poslušanje"]
                  : projectOptions.length
                    ? projectOptions
                    : ["Prijava"]
                ).map((option, index) => (
                  <div
                    key={option}
                    className="flex items-center space-x-3 rounded-lg border border-border p-3 transition-colors data-[state=checked]:border-accent"
                  >
                    <RadioGroupItem
                      value={option}
                      id={`project-option-${index}`}
                      className="border-muted-foreground text-accent data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=checked]:text-accent-foreground"
                    />
                    <Label htmlFor={`project-option-${index}`} className="cursor-pointer text-foreground">
                      {option}
                    </Label>
                  </div>
                ))}
              </RadioGroup>
              {type === "baroque" && (
                <p className="text-sm text-muted-foreground">
                  Kotizacija je v obeh primerih <span className="font-semibold text-foreground">20 €</span>.
                </p>
              )}
              {type === "project" && projectFee && (
                <p className="text-sm text-muted-foreground">
                  Kotizacija: <span className="font-semibold text-foreground">{projectFee}</span>.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="contact-message" className="text-foreground">
                Sporočilo <span className="text-accent">*</span>
              </Label>
              <Textarea
                id="contact-message"
                placeholder="Napišite svoje sporočilo..."
                rows={5}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="bg-background border-border text-foreground placeholder:text-muted-foreground resize-none"
                disabled={sending}
              />
            </div>
          )}

          {/* Honeypot spam protection */}
          <input type="checkbox" name="botcheck" className="hidden" style={{ display: "none" }} />

          <Button
            onClick={handleSend}
            disabled={sending}
            className="w-full bg-accent text-accent-foreground hover:bg-accent/90 mt-2"
          >
            {sending ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                POŠILJANJE...
              </>
            ) : (
              <>
                <Send className="mr-2 h-4 w-4" />
                POŠLJI
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default ContactFormDialog;