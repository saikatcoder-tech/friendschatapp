export default function Avatar({ name, image }) {
  const initials = name?.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase() || '?'
  return <span className="avatar" aria-hidden="true">{image ? <img src={image} alt="" /> : initials}</span>
}
