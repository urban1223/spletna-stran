export interface Project {
  slug: string;
  title: string;
  shortDescription: string;
  fullDescription: string;
  category: "education" | "research";
  dateText?: string;
  timeText?: string;
  location?: string;
  performers?: string;
  imageData?: string | null;
  fee?: string;
  reservationEnabled?: boolean;
  registrationOptions?: string[];
  past?: boolean;
  sortOrder?: number;
  cta?: string;
  link?: string | null;
}
