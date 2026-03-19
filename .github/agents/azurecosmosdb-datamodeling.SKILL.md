# Skill: Azure Cosmos DB Data Modeling

## Domain

Azure Cosmos DB NoSQL modeling, partitioning, and scaling.

## Best Practices

- Minimize cross-partition queries and joins.
- Use high-cardinality partition keys that match query patterns.
- Prefer embedding related data, but avoid large items (>2MB).
- Use hierarchical partition keys for scale.
- Evenly distribute data to avoid hot partitions.
- Use the latest SDK and handle 429 errors with retry logic.
- Monitor and tune RUs for performance and cost.

## Use Cases

- Cosmos DB schema design
- High-scale NoSQL workloads
- Data modeling workshops

## References
- [Cosmos DB Data Modeling](https://learn.microsoft.com/azure/cosmos-db/nosql/modeling-data)
- [Partitioning Best Practices](https://learn.microsoft.com/azure/cosmos-db/nosql/partitioning-overview)
