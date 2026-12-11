import { Link } from 'react-router';
import { eadAddressProfileUrl } from './eadBankPayer';

export default function EadBankPayerNotice({ message, courseId }: { message: string; courseId?: string }) {
  return (
    <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs font-bold leading-relaxed text-amber-900">
      <p>{message}</p>
      <Link to={eadAddressProfileUrl(courseId)} className="mt-2 inline-flex min-h-11 items-center rounded-xl border border-amber-300 bg-white px-4 focus-visible:ring-2 focus-visible:ring-amber-500">
        Completar cadastro
      </Link>
    </div>
  );
}
