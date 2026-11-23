import { useState } from "react";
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
  type?: "continua" | "prigode" | "baroque";
}

const WEB3FORMS_ACCESS_KEY = import.meta.env.VITE_WEB3FORMS_ACCESS_KEY;

const ContactFormDialog = ({ open, onOpenChange, type = "continua" }: ContactFormDialogProps) => {
  const titles = {
    continua: "Prijava na tečaj bassa continua",
    prigode: "Povpraševanje – Prigode palčka Piščalčka",
    baroque: "Prijava – Uvod v baročno literaturo",
  };

  const defaultSubjects = {
    continua: "Prijava – Tečaj bassa continua",
    prigode: "Povpraševanje – Prigode palčka Piščalčka",
    baroque: "Prijava – Uvod v baročno literaturo – delavnica s Hagar Girsai",
  };

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [participation, setParticipation] = useState("Aktivno sodelovanje – individualna ura");
  const [sending, setSending] = useState(false);

  const handleSend = async () => {
    if (!name.trim() || !email.trim() || (type !== "baroque" && !message.trim())) {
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
          message: type === "baroque"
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

          {type === "baroque" ? (
            <div className="space-y-3">
              <Label className="text-foreground">
                Način sodelovanja <span className="text-accent">*</span>
              </Label>
              <RadioGroup
                value={participation}
                onValueChange={setParticipation}
                className="gap-3"
              >
                <div className="flex items-center space-x-3 rounded-lg border border-border p-3">
                  <RadioGroupItem value="Aktivno sodelovanje – individualna ura" id="baroque-active" />
                  <Label htmlFor="baroque-active" className="cursor-pointer text-foreground">
                    Aktivno sodelovanje – individualna ura
                  </Label>
                </div>
                <div className="flex items-center space-x-3 rounded-lg border border-border p-3">
                  <RadioGroupItem value="Pasivno poslušanje" id="baroque-passive" />
                  <Label htmlFor="baroque-passive" className="cursor-pointer text-foreground">
                    Pasivno poslušanje
                  </Label>
                </div>
              </RadioGroup>
              <p className="text-sm text-muted-foreground">
                Kotizacija je v obeh primerih <span className="font-semibold text-foreground">20 €</span>.
              </p>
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