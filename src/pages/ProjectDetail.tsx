import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Share2 } from "lucide-react";
import { toast } from "sonner";
import Seo from "@/components/Seo";
import { Button } from "@/components/ui/button";
import ContactFormDialog from "@/components/ContactFormDialog";
import NewsLinkedText, { newsPlainText } from "@/components/NewsLinkedText";
import { getProject } from "@/lib/projects-api";

const ProjectDetail = () => {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const { data: project, isLoading, isError } = useQuery({
    queryKey: ["project", slug],
    queryFn: () => getProject(slug || ""),
    enabled: Boolean(slug),
    retry: false,
  });

  if (isLoading) {
    return <div className="min-h-screen flex items-center justify-center text-muted-foreground">Nalaganje projekta …</div>;
  }

  if (isError || !project) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-6 px-4 text-center">
        <p className="text-2xl text-muted-foreground">Projekt ni bil najden.</p>
        <Button onClick={() => navigate("/projekti")}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Nazaj na projekte
        </Button>
      </div>
    );
  }

  const description = newsPlainText(project.shortDescription || project.fullDescription);
  const share = async () => {
    try {
      if (navigator.share) {
        await navigator.share({ title: project.title, url: window.location.href });
      } else {
        await navigator.clipboard.writeText(window.location.href);
        toast.success("Povezava je kopirana.");
      }
    } catch {
      toast.error("Deljenje ni uspelo.");
    }
  };

  return (
    <div className="min-h-screen">
      <Seo
        title={project.title}
        path={`/projekti/${project.slug}`}
        description={description}
        type="article"
        jsonLd={{
          "@context": "https://schema.org",
          "@type": "EducationEvent",
          name: project.title,
          description,
          location: project.location
            ? { "@type": "Place", name: project.location }
            : undefined,
          performer: project.performers
            ? { "@type": "Person", name: project.performers }
            : undefined,
          offers: project.fee
            ? { "@type": "Offer", price: project.fee.replace(/\D/g, "") || undefined, priceCurrency: "EUR" }
            : undefined,
        }}
      />
      {project.imageData && (
        <img
          src={project.imageData}
          alt={project.title}
          className="h-56 w-full object-cover sm:h-72"
        />
      )}
      <div className="container mx-auto max-w-4xl px-6 py-10 sm:px-12 sm:py-14">
        <button
          onClick={() => navigate("/projekti")}
          className="mb-8 flex items-center gap-2 text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Nazaj na projekte
        </button>
        <h1 className="text-3xl leading-tight text-accent sm:text-5xl">{project.title}</h1>

        <div className="mt-6 grid gap-3 rounded-lg border border-border p-5 sm:grid-cols-2">
          {project.dateText && <p><span className="font-semibold text-foreground">Termin:</span> <span className="ml-2 text-muted-foreground">{project.dateText}{project.timeText ? `, ob ${project.timeText}` : ""}</span></p>}
          {project.location && <p><span className="font-semibold text-foreground">Lokacija:</span> <span className="ml-2 text-muted-foreground">{project.location}</span></p>}
          {project.performers && <p><span className="font-semibold text-foreground">Izvajalci:</span> <span className="ml-2 text-muted-foreground">{project.performers}</span></p>}
          {project.fee && <p><span className="font-semibold text-foreground">Kotizacija:</span> <span className="ml-2 text-muted-foreground">{project.fee}</span></p>}
        </div>

        <div className="pt-7 text-base leading-8 text-foreground/90 sm:text-lg">
          <NewsLinkedText text={project.fullDescription || project.shortDescription} />
        </div>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          {project.reservationEnabled && (
            <Button
              className="flex-1 bg-accent text-accent-foreground hover:bg-accent/90"
              onClick={() => setRegistrationOpen(true)}
            >
              PRIJAVA NA IZOBRAŽEVANJE
            </Button>
          )}
          {project.link && (
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => window.open(project.link!, "_blank", "noopener,noreferrer")}
            >
              ODJDI NA POVEZAVO
            </Button>
          )}
          <Button variant="outline" className="flex-1" onClick={() => void share()}>
            <Share2 className="mr-2 h-4 w-4" />
            DELI PROJEKT
          </Button>
        </div>
      </div>

      <ContactFormDialog
        open={registrationOpen}
        onOpenChange={setRegistrationOpen}
        type="project"
        projectTitle={project.title}
        projectOptions={project.registrationOptions}
        projectFee={project.fee}
      />
    </div>
  );
};

export default ProjectDetail;
