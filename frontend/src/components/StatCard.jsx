function StatCard({
    title,
    value,
    subtitle,
    icon,
}) {
    return (
        <div className="stat-card">
            <div className="stat-card-top">
                <div>
                    <p className="stat-title">
                        {title}
                    </p>

                    <h3 className="stat-value">
                        {value}
                    </h3>
                </div>

                <div className="stat-icon">
                    {icon}
                </div>
            </div>

            {subtitle && (
                <p className="stat-subtitle">
                    {subtitle}
                </p>
            )}
        </div>
    );
}

export default StatCard;